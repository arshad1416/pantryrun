/** InviteScanner — full-screen scan of another phone's family QR code. */

import React, { useCallback, useRef, useState } from 'react';
import { Modal } from 'react-native';
import { parseInviteUrl } from '../setup/invite-url';
import ScannerView from './ScannerView';

const HINT = 'Point at the QR code on their phone';

interface InviteScannerProps {
  visible: boolean;
  onScan: (token: string) => void;
  onCancel: () => void;
}

export default function InviteScanner({ visible, onScan, onCancel }: InviteScannerProps) {
  const [hint, setHint] = useState(HINT);
  // The camera reports the same code many times a second; only the first counts.
  const done = useRef(false);

  const handleData = useCallback(
    (data: string) => {
      if (done.current) return;
      const token = parseInviteUrl(data);
      if (!token) {
        setHint("That isn't a PantryRun code. On their phone, open Family and tap Show QR code.");
        return;
      }
      done.current = true;
      onScan(token);
    },
    [onScan],
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onCancel}
      onShow={() => {
        done.current = false;
        setHint(HINT);
      }}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <ScannerView types={['qr']} shape="square" hint={hint} onData={handleData} onClose={onCancel} />
    </Modal>
  );
}
