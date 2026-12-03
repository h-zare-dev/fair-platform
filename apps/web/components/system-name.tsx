'use client';

import { createContext, useContext, type ReactNode } from 'react';

const SystemNameContext = createContext('اینترنت عادلانه');

export function SystemNameProvider({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <SystemNameContext.Provider value={name}>
      {children}
    </SystemNameContext.Provider>
  );
}

export function useSystemName() {
  return useContext(SystemNameContext);
}

export function SystemWordmark() {
  const name = useSystemName();
  return (
    <>
      <span className="brand-mark" aria-hidden="true">
        {Array.from(name)[0]}
      </span>
      <span className="brand-text">
        {name}
        <small>پنل مدیریت</small>
      </span>
    </>
  );
}
