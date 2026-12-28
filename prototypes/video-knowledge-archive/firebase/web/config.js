// Which database this screen may talk to. Only emulators on this very computer, and nothing when any part is missing or odd.
const HERE = ["127.0.0.1", "localhost"];
const place = text => typeof text === "string" && new RegExp(`^(${HERE.map(h => h.replaceAll(".", "\\.")).join("|")}):([1-9]\\d{1,4})$`).exec(text);

/** The checked settings, or null. Google never gives a real project a name that starts with "demo-". */
export function local(config, hostname) {
  const { projectId, auth, firestore, ...more } = config && typeof config === "object" ? config : {};
  const [a, f] = [place(auth), place(firestore)];
  if (!HERE.includes(hostname) || typeof projectId !== "string" || !/^demo-[a-z0-9-]{1,25}$/.test(projectId) || !a || !f || Object.keys(more).length) return null;
  return { projectId, auth: `http://${a[0]}`, firestore: { host: f[1], port: Number(f[2]) } };
}
