import { describe, expect, it } from "vitest";
import { GOOGLE_SIGN_IN_MESSAGES, googleStartUrl, takeSignInOutcome } from "./googleSignIn";

function fakeHistory() {
  const urls: string[] = [];
  return { urls, replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => void urls.push(String(url)) };
}

describe("google sign-in", () => {
  it("starts the round trip with the route to come back to", () => {
    expect(googleStartUrl("#/design/abc")).toBe("/api/auth/google/start?return=%23%2Fdesign%2Fabc");
    expect(googleStartUrl("")).toBe("/api/auth/google/start?return=%23%2F");
    expect(googleStartUrl("javascript:alert(1)")).toBe("/api/auth/google/start?return=%23%2F");
  });

  it("turns the outcome into a plain message once and removes it from the address", () => {
    const history = fakeHistory();
    expect(takeSignInOutcome({ search: "?signin=cancelled", pathname: "/", hash: "#/design/x" }, history)).toBe(GOOGLE_SIGN_IN_MESSAGES.cancelled);
    expect(history.urls).toEqual(["/#/design/x"]);
    expect(takeSignInOutcome({ search: "?a=1&signin=unavailable", pathname: "/", hash: "#/" }, history)).toBe(GOOGLE_SIGN_IN_MESSAGES.unavailable);
    expect(history.urls[1]).toBe("/?a=1#/");
    expect(takeSignInOutcome({ search: "?signin=<script>", pathname: "/", hash: "" }, history)).toBe(GOOGLE_SIGN_IN_MESSAGES.failed);
  });

  it("does nothing on an ordinary visit", () => {
    const history = fakeHistory();
    expect(takeSignInOutcome({ search: "", pathname: "/", hash: "#/" }, history)).toBeNull();
    expect(history.urls).toEqual([]);
  });
});
