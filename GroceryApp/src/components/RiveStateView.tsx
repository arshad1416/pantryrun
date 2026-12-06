/**
 * RiveStateView — a small Rive artboard that shows `fallback` until the file
 * has loaded, and for good if anything goes wrong (missing .riv, missing
 * native module, unknown artboard or property, runtime error).
 *
 * Parents decide whether to render it at all (getRive(), a source, reduce
 * motion); this component handles failures after that point.
 *
 * Control is by data binding: the library's state-machine input API is
 * deprecated and throws, so `boolean` names a boolean property on the
 * artboard's view model.
 */

import React, { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { RiveModule } from './riveSupport';

interface RiveStateViewProps {
  rive: RiveModule;
  source: number;
  artboardName: string;
  stateMachineName: string;
  size: number;
  fallback: ReactNode;
  /** A view-model boolean to keep in step with `value`. */
  boolean?: { name: string; value: boolean };
}

class FailSafe extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    // Fall back silently: the static version is a complete UI.
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Inner({
  rive,
  source,
  artboardName,
  stateMachineName,
  size,
  fallback,
  boolean,
}: RiveStateViewProps) {
  const { RiveView, Fit, useRiveFile, useViewModelInstance, useRiveBoolean } = rive;
  const [viewFailed, setViewFailed] = useState(false);
  const initial = useRef(boolean?.value ?? false);

  const { riveFile, error: fileError } = useRiveFile(source);
  const { instance, error: instanceError } = useViewModelInstance(riveFile, {
    async: true,
    artboardName,
    onInit: boolean
      ? (vmi) => {
          vmi.booleanProperty(boolean.name)?.set(initial.current);
        }
      : undefined,
  });
  const { setValue, error: propertyError } = useRiveBoolean(
    boolean?.name ?? '',
    boolean ? instance : null,
  );

  const wanted = boolean?.value;
  useEffect(() => {
    if (wanted !== undefined) setValue(wanted);
  }, [wanted, setValue]);

  const failed = Boolean(fileError || instanceError || (boolean && propertyError) || viewFailed);
  if (failed) return <>{fallback}</>;
  if (!riveFile || !instance) return <>{fallback}</>;

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <RiveView
        file={riveFile}
        artboardName={artboardName}
        stateMachineName={stateMachineName}
        dataBind={instance}
        autoPlay
        fit={Fit.Contain}
        onError={() => setViewFailed(true)}
        style={{ width: size, height: size }}
      />
    </View>
  );
}

export default function RiveStateView(props: RiveStateViewProps) {
  return (
    <FailSafe fallback={props.fallback}>
      <Inner {...props} />
    </FailSafe>
  );
}
