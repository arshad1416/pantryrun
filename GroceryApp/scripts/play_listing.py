"""Show or update PantryRun's Google Play store page.

The words come from the code blocks in docs/PLAY_LISTING.md and the pictures
from assets/screenshots/play, so the repo is the source of the store page.

    play_listing.py show    print what Play Console holds now, and in which
                            countries (changes nothing)
    play_listing.py apply   replace it, which also sends it to Google for review

Needs PLAY_KEY, the JSON key of the Play service account, and
`pip install google-auth requests`.
"""
import json
import os
import re
import sys
from pathlib import Path

from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account

REPO = Path(__file__).resolve().parents[2]
PICTURES = REPO / "assets/screenshots/play"
APP = "androidpublisher/v3/applications/com.shiftlogichq.pantryrun"
HOST = "https://androidpublisher.googleapis.com"
CONTACT = {
    "contactEmail": "support@pantryrun.app",
    "contactWebsite": "https://www.pantryrun.app",
}
IMAGES = {
    "icon": ["icon-512.png"],
    "featureGraphic": ["feature-graphic.png"],
    "phoneScreenshots": [f"screenshot-{n}.jpg" for n in range(1, 7)],
}


def listing_text():
    page = (REPO / "GroceryApp/docs/PLAY_LISTING.md").read_text()
    title, short, full = (b.strip() for b in re.findall(r"```\n(.*?)```", page, re.S))
    for words, limit in ((title, 30), (short, 80), (full, 4000)):
        if not 0 < len(words) <= limit:
            sys.exit(f"{len(words)} characters, but Play allows {limit}: {words[:60]}")
    return {"title": title, "shortDescription": short, "fullDescription": full}


def main(mode):
    credentials = service_account.Credentials.from_service_account_info(
        json.loads(os.environ["PLAY_KEY"]),
        scopes=["https://www.googleapis.com/auth/androidpublisher"],
    )
    session = AuthorizedSession(credentials)

    def call(method, path, upload=False, **kwargs):
        url = f"{HOST}/{'upload/' if upload else ''}{APP}/edits{path}"
        reply = session.request(method, url, timeout=60, **kwargs)
        if not reply.ok:
            sys.exit(f"{method} {path or '/'} failed: {reply.status_code} {reply.text}")
        return reply.json() if reply.text else {}

    edit = "/" + call("POST", "", json={})["id"]
    details = call("GET", f"{edit}/details")
    language = details["defaultLanguage"]
    listing = f"{edit}/listings/{language}"

    if mode == "show":
        listings = call("GET", f"{edit}/listings").get("listings", [])
        print(json.dumps({"details": details, "listings": listings}, indent=2))
        for kind in IMAGES:
            print(kind, len(call("GET", f"{listing}/{kind}").get("images", [])))
        for track in ("alpha", "production"):
            print(track, json.dumps(call("GET", f"{edit}/countryAvailability/{track}")))
        call("DELETE", edit)
        return

    call("PUT", listing, json={"language": language, **listing_text()})
    call("PATCH", f"{edit}/details", json=CONTACT)
    for kind, names in IMAGES.items():
        call("DELETE", f"{listing}/{kind}")
        for name in names:
            kind_of_file = "image/png" if name.endswith("png") else "image/jpeg"
            call("POST", f"{listing}/{kind}", upload=True, params={"uploadType": "media"},
                 headers={"Content-Type": kind_of_file}, data=(PICTURES / name).read_bytes())
    # Play refuses to hold this app's changes back: a commit goes to review.
    call("POST", f"{edit}:commit")
    print(f"Sent the {language} store page to Google for review.")


if __name__ == "__main__":
    if sys.argv[1:] not in (["show"], ["apply"]):
        sys.exit(__doc__)
    main(sys.argv[1])
