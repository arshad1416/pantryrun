package expo.modules.keybackup

import android.content.Context
import com.google.android.gms.auth.blockstore.Blockstore
import com.google.android.gms.auth.blockstore.BlockstoreClient
import com.google.android.gms.auth.blockstore.DeleteBytesRequest
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest
import com.google.android.gms.auth.blockstore.StoreBytesData
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Stores one small secret in Google Block Store.
 *
 * Block Store keeps the bytes on the device and, when the user has a screen
 * lock and a Google account, can back them up end-to-end encrypted with that
 * screen lock. They come back on a new phone during setup (cloud restore or
 * device-to-device transfer). This is separate from Android Auto Backup,
 * which the app keeps disabled (allowBackup=false).
 *
 * Cloud backup is requested ONLY when isEndToEndEncryptionAvailable() is true;
 * otherwise the copy stays local and save() resolves false.
 *
 * No value is ever logged or put into an error message.
 */
class KeyBackupModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun playServicesAvailable(): Boolean =
    try {
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) ==
        ConnectionResult.SUCCESS
    } catch (_: Throwable) {
      false
    }

  private fun client(): BlockstoreClient = Blockstore.getClient(context)

  override fun definition() = ModuleDefinition {
    Name("KeyBackup")

    Constant("provider") {
      "google"
    }

    AsyncFunction("isAvailable") { promise: Promise ->
      promise.resolve(playServicesAvailable())
    }

    AsyncFunction("save") { value: String, promise: Promise ->
      if (!playServicesAvailable()) {
        promise.reject(UNAVAILABLE, "Google Play services is not available", null)
        return@AsyncFunction
      }
      val bytes = value.toByteArray(Charsets.UTF_8)
      val blockstore = try {
        client()
      } catch (t: Throwable) {
        promise.reject(UNAVAILABLE, "Block Store client unavailable", null)
        return@AsyncFunction
      }
      blockstore.isEndToEndEncryptionAvailable
        .addOnCompleteListener { e2eeTask ->
          val e2ee = e2eeTask.isSuccessful && e2eeTask.result == true
          val data = StoreBytesData.Builder()
            .setKey(DATA_KEY)
            .setBytes(bytes)
            .setShouldBackupToCloud(e2ee)
            .build()
          blockstore.storeBytes(data)
            .addOnSuccessListener { promise.resolve(e2ee) }
            .addOnFailureListener { promise.reject(STORE_FAILED, "Block Store write failed", null) }
        }
    }

    AsyncFunction("load") { promise: Promise ->
      if (!playServicesAvailable()) {
        promise.resolve(null)
        return@AsyncFunction
      }
      val request = RetrieveBytesRequest.Builder()
        .setKeys(listOf(DATA_KEY))
        .build()
      try {
        client().retrieveBytes(request)
          .addOnSuccessListener { response ->
            val bytes = response.blockstoreDataMap[DATA_KEY]?.bytes
            if (bytes == null || bytes.isEmpty()) {
              promise.resolve(null)
            } else {
              promise.resolve(String(bytes, Charsets.UTF_8))
            }
          }
          .addOnFailureListener { promise.reject(READ_FAILED, "Block Store read failed", null) }
      } catch (t: Throwable) {
        promise.reject(UNAVAILABLE, "Block Store client unavailable", null)
      }
    }

    AsyncFunction("clear") { promise: Promise ->
      if (!playServicesAvailable()) {
        // Nothing can have been stored through an unavailable Block Store.
        promise.resolve(null)
        return@AsyncFunction
      }
      val request = DeleteBytesRequest.Builder()
        .setKeys(listOf(DATA_KEY))
        .build()
      try {
        client().deleteBytes(request)
          // Resolves false when nothing was stored under the key: still "cleared".
          .addOnSuccessListener { promise.resolve(null) }
          .addOnFailureListener { promise.reject(DELETE_FAILED, "Block Store delete failed", null) }
      } catch (t: Throwable) {
        promise.reject(UNAVAILABLE, "Block Store client unavailable", null)
      }
    }

    AsyncFunction("isCloudBacked") { promise: Promise ->
      if (!playServicesAvailable()) {
        promise.resolve(false)
        return@AsyncFunction
      }
      try {
        client().isEndToEndEncryptionAvailable
          .addOnSuccessListener { available -> promise.resolve(available == true) }
          .addOnFailureListener { promise.resolve(false) }
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  companion object {
    private const val DATA_KEY = "pantryrun.familykey.v1"
    private const val UNAVAILABLE = "ERR_KEY_BACKUP_UNAVAILABLE"
    private const val STORE_FAILED = "ERR_KEY_BACKUP_STORE"
    private const val READ_FAILED = "ERR_KEY_BACKUP_READ"
    private const val DELETE_FAILED = "ERR_KEY_BACKUP_DELETE"
  }
}
