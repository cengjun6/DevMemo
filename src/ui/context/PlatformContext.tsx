import React, { createContext, useContext } from 'react';
import type { IPlatformAdapter } from '../../domain/ports/adapters';

const PlatformContext = createContext<IPlatformAdapter | null>(null);

export interface PlatformProviderProps {
  adapter: IPlatformAdapter;
  children: React.ReactNode;
}

export function PlatformProvider({ adapter, children }: PlatformProviderProps) {
  return <PlatformContext.Provider value={adapter}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): IPlatformAdapter {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within a PlatformProvider.');
  }
  return ctx;
}
