import { create } from "zustand";
import type { Account } from "../services/account/accountClient";

/**
 * Who is signed in. `unknown` until the first check; `unavailable` when accounts can't be
 * reached (the backend or its database is down): the editor works the same, the account
 * menu just hides. Written by `features/account/session.ts`.
 */
export type AccountState =
  | { status: "unknown" }
  | { status: "signed-out" }
  | { status: "signed-in"; account: Account }
  | { status: "unavailable" };

export const createInitialAccountState = (): AccountState => ({ status: "unknown" });

export const useAccountStore = create<AccountState>()(() => createInitialAccountState());
