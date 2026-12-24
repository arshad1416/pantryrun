// Hands the invite to the app through the pantryrun:// link every build registers.
// Nothing on this page is sent anywhere.
(function () {
  var token = new URLSearchParams(window.location.search).get('token');
  if (token) {
    document.getElementById('open').href = 'pantryrun://invite?token=' + encodeURIComponent(token);
  } else {
    document.getElementById('ready').hidden = true;
    document.getElementById('broken').hidden = false;
  }
})();
