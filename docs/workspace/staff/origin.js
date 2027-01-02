// Where the staff screen may run (docs/staff-launch.md). Always empty here: this repository is the shared address. site_files.py fills it in on the screen's own address,
// and the server has its own from the owner (the property `home`), so that address stands in no public file of this repository.
export const HOME = "";
/** Every app of this repository shares this address, and with it the browser's storage. Never good enough for signing in. */
export const SHARED = "https://hansom81-art.github.io";
export const here = (at, home = HOME) => home !== "" && home !== SHARED && at === home;
