import ExpoModulesCore
import Security

/**
 * Stores one small secret as a generic-password keychain item that iCloud
 * Keychain syncs to the user's other Apple devices and restores onto a new
 * iPhone signed in to the same Apple account.
 *
 * - kSecAttrSynchronizable = true: the item is eligible for iCloud Keychain
 *   sync (end-to-end encrypted by Apple; Apple cannot read it).
 * - kSecAttrAccessibleAfterFirstUnlock (NOT ...ThisDeviceOnly): the
 *   ThisDeviceOnly classes are never synced, which would defeat the point.
 *
 * Whether iCloud Keychain is actually switched on cannot be read by an app,
 * so isCloudBacked() reports true once a synchronizable write succeeds.
 */
public class KeyBackupModule: Module {
  private static let service = "app.pantryrun.familykey-backup"
  private static let account = "v1"

  public func definition() -> ModuleDefinition {
    Name("KeyBackup")

    Constant("provider") {
      "apple"
    }

    AsyncFunction("isAvailable") { () -> Bool in
      return true
    }

    AsyncFunction("save") { (value: String) -> Bool in
      guard let data = value.data(using: .utf8) else {
        throw KeyBackupKeychainException(errSecParam)
      }

      // Update in place first so there is never a moment with no copy.
      let match: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Self.service,
        kSecAttrAccount as String: Self.account,
        kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
      ]
      let changes: [String: Any] = [
        kSecValueData as String: data,
        kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
      ]
      let updateStatus = SecItemUpdate(match as CFDictionary, changes as CFDictionary)
      if updateStatus == errSecSuccess {
        return true
      }
      if updateStatus != errSecItemNotFound {
        throw KeyBackupKeychainException(updateStatus)
      }

      var add = match
      add[kSecValueData as String] = data
      add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
      let addStatus = SecItemAdd(add as CFDictionary, nil)
      guard addStatus == errSecSuccess else {
        throw KeyBackupKeychainException(addStatus)
      }
      return true
    }

    AsyncFunction("load") { () -> String? in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Self.service,
        kSecAttrAccount as String: Self.account,
        kSecAttrSynchronizable as String: kSecAttrSynchronizableAny,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: kCFBooleanTrue as Any,
      ]
      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)
      if status == errSecItemNotFound {
        return nil
      }
      guard status == errSecSuccess else {
        throw KeyBackupKeychainException(status)
      }
      guard let data = result as? Data else {
        return nil
      }
      return String(data: data, encoding: .utf8)
    }

    AsyncFunction("clear") { () -> Void in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Self.service,
        kSecAttrAccount as String: Self.account,
        // Any: also removes a non-synchronizable copy if one ever existed.
        kSecAttrSynchronizable as String: kSecAttrSynchronizableAny,
      ]
      let status = SecItemDelete(query as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw KeyBackupKeychainException(status)
      }
    }

    AsyncFunction("isCloudBacked") { () -> Bool in
      return true
    }
  }
}

/// Carries only the OSStatus — never the stored value.
internal final class KeyBackupKeychainException: GenericException<OSStatus> {
  override var reason: String {
    return "Keychain operation failed (OSStatus \(param))"
  }
}
