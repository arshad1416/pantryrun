/**
 * ErrorBoundary — catches unhandled render errors and shows a recovery UI
 * instead of a blank/black screen.
 */

import React, { Component, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PageButton, PageCard, PageText, usePageTheme } from './PageKit';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
    import('../diagnostics/crash')
      .then(({ reportCrash }) => reportCrash('error_boundary', error, true))
      .catch(() => {});
  }

  handleReset = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (this.state.hasError) {
      return <Recovery onRetry={this.handleReset} />;
    }
    return this.props.children;
  }
}

function Recovery({ onRetry }: { onRetry: () => void }) {
  const theme = usePageTheme();
  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <PageCard title="Something went wrong">
        <PageText>Your lists are safe on this phone. Try again, and if this keeps happening, close PantryRun and open it.</PageText>
        <PageButton label="Try again" onPress={onRetry} />
      </PageCard>
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1, justifyContent: 'center' } });
