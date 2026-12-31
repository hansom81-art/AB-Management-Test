// Where the staff screen may run (docs/staff-launch.md). Empty: no address of its own is approved yet, so the screen and the server both refuse everyone.
export const HOME = "";
/** Every app of this repository shares this address, and with it the browser's storage. Never good enough for signing in. */
export const SHARED = "https://hansom81-art.github.io";
export const here = at => HOME !== "" && HOME !== SHARED && at === HOME;
