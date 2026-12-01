import { designsClient, type DesignsClient } from "../../services/designs/designsClient";
import { useAccountStore, type AccountState } from "../../store/accountStore";
import { useEditorStore } from "../../store/editorStore";
import { loadSession } from "../account/session";
import { useScreen } from "../app/route";
import { loadDocument } from "../commands/dispatch";
import { createEmptyDocument } from "../document/createDocument";
import { openDraft, refreshDrafts } from "../persistence/drafts";
import type { DraftStorage, SyncStore } from "../persistence/storage";
import { createSyncEngine, type SyncEngine } from "./syncEngine";
import type { SyncNotes } from "./syncingStorage";
import { createInitialSyncStatus, useSyncStatus } from "./syncStatus";

/*
 * Runs one sync engine for whoever is signed in (P-4). Signing in starts it
 * (download, then pending uploads, then the upload offer); signing out stops it
 * and keeps every draft in this browser. Home showing and the window regaining
 * focus download changes; coming back online retries; hiding the page uploads
 * what is waiting.
 *
 * The upload offer: drafts that were only in this browser when the engine
 * started wait until the person answers "Save the N designs in this browser to
 * your account?" once per account (remembered in localStorage).
 */

export interface SyncSetup {
  storage: DraftStorage;
  records: SyncStore;
  client?: DesignsClient;
  /** Where the offer's answer is remembered (localStorage in the app). */
  offers?: Pick<Storage, "getItem" | "setItem">;
  delay?: number;
}

let current: { engine: SyncEngine; accountId: string; offers: Pick<Storage, "getItem" | "setItem"> } | null = null;

/** The running engine; null when signed out. */
export const activeSync = (): SyncEngine | null => current?.engine ?? null;

/**
 * Drafts written while the account check hadn't answered yet (the app opening on
 * `#/new`): if someone turns out to be signed in, they are theirs and upload; if not,
 * they are just drafts in this browser.
 */
const writtenBeforeSignIn = new Set<string>();
let accountKnown = false;
const recordEarlyWrite = async (id: string) => {
  if (!accountKnown) writtenBeforeSignIn.add(id);
};
const earlyNotes: SyncNotes = { noteSaved: recordEarlyWrite, noteThumbnail: recordEarlyWrite, noteRemoved: async (id) => void writtenBeforeSignIn.delete(id) };

/** Whom `syncingStorage` tells about local writes: the running engine, or the early-write record before the account is known. */
export const syncNotes = (): SyncNotes | null => current?.engine ?? (accountKnown ? null : earlyNotes);

export const offerKey = (accountId: string) => `vc.uploadOffer.${accountId}`;

/** True while the person is in the editor on this design (it is never replaced under them). */
const isOpen = (id: string) => useScreen.getState().screen === "editor" && useEditorStore.getState().document.id === id;

/** The editor still holds the last design shown: keep it in step with what was downloaded or removed. */
async function onReplaced(id: string, removed: boolean): Promise<void> {
  if (useEditorStore.getState().document.id !== id) return;
  if (removed) loadDocument(createEmptyDocument(), { saved: false });
  else await openDraft(id);
}

const memoryOffers = (): Pick<Storage, "getItem" | "setItem"> => {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
};

export function startSync(setup: SyncSetup): () => void {
  const client = setup.client ?? designsClient;
  const offers = setup.offers ?? (typeof localStorage !== "undefined" ? localStorage : memoryOffers());
  let accountId: string | null = null;
  accountKnown = false;
  writtenBeforeSignIn.clear();

  const begin = (id: string) => {
    const engine = createSyncEngine({
      client,
      storage: setup.storage,
      records: setup.records,
      accountId: id,
      delay: setup.delay,
      isOpen,
      onReplaced,
      onChanged: () => refreshDrafts().catch(() => []),
      onSignedOut: () => void loadSession(),
    });
    current = { engine, accountId: id, offers };
    const early = [...writtenBeforeSignIn];
    writtenBeforeSignIn.clear();
    void engine
      .start(early)
      .catch(() => undefined)
      .then(() => {
        if (current?.engine !== engine) return;
        const waiting = offers.getItem(offerKey(id)) ? 0 : engine.localOnly().length;
        useSyncStatus.setState({ offer: waiting });
      });
  };
  const end = () => {
    current?.engine.stop();
    current = null;
    useSyncStatus.setState(createInitialSyncStatus(), true);
  };
  const follow = (state: AccountState) => {
    if (state.status !== "unknown") {
      accountKnown = true;
      if (state.status !== "signed-in") writtenBeforeSignIn.clear();
    }
    const id = state.status === "signed-in" ? state.account.id : null;
    if (id === accountId) return;
    accountId = id;
    end();
    if (id) begin(id);
  };

  follow(useAccountStore.getState());
  const unsubscribeAccount = useAccountStore.subscribe(follow);
  const unsubscribeScreen = useScreen.subscribe((state, previous) => {
    if (state.screen === "home" && previous.screen !== "home") void activeSync()?.pull();
  });
  const hasWindow = typeof window !== "undefined";
  const onFocus = () => void activeSync()?.pull();
  const onOnline = () => activeSync()?.retryNow();
  const onHide = () => {
    if (document.visibilityState === "hidden") void activeSync()?.flush();
  };
  if (hasWindow) {
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onHide);
  }
  return () => {
    unsubscribeAccount();
    unsubscribeScreen();
    if (hasWindow) {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onHide);
    }
    end();
  };
}

/** The upload offer's answer: save the drafts in this browser to the account, or leave them here. */
export async function answerUploadOffer(save: boolean): Promise<void> {
  const running = current;
  if (!running) return;
  running.offers.setItem(offerKey(running.accountId), save ? "done" : "declined");
  useSyncStatus.setState({ offer: 0 });
  if (save) await running.engine.uploadLocalDrafts();
}
