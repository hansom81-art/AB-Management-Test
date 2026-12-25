// Reads the JSON that #58's Archive.view() produces (prototypes/journal, docs/journal-archive.md).
const seoul = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", dateStyle: "short" });
const clean = text => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** The calendar day in Korea of a time in seconds. */
export const dayOf = at => seoul.format(new Date(at * 1000));

export function read(data) {
  if (data?.schema !== "archive-view/1") throw new Error("지원하지 않는 데이터 형식입니다.");
  if (data.synthetic !== true) throw new Error("이 시험판은 합성 데이터만 표시합니다.");
  const byId = new Map();
  const records = data.timeline.map(line => {
    const record = { ...line, id: line.refs[0].id, passages: [],
      talk: line.refs[0].ref.replace(/\/[^/]*$/, "") };
    for (const ref of line.refs) byId.set(ref.id, record);
    return record;
  });
  // A statement whose evidence is not on the timeline cannot be checked, so it is not shown.
  const backed = ids => ids.length > 0 && ids.every(id => byId.has(id));
  const sources = ids => [...new Set(ids.map(id => byId.get(id)))];
  /** What came right after a question in the same conversation on the same day. */
  const next = r => records.slice(records.indexOf(r) + 1).find(o => o.talk === r.talk && o.day === r.day) || null;

  const passages = data.passages.filter(p => backed(p.evidence))
    .map(p => ({ name: p.passage, days: p.days.length, records: sources(p.evidence) }));
  for (const p of passages) for (const r of p.records) r.passages.push(p.name);
  const marks = data.marks.map(m => ({ ...m, day: dayOf(m.at), record: byId.get(m.message) || null }))
    .sort((a, b) => b.at - a.at);
  return {
    records,
    passages,
    repeats: data.repeats.filter(r => backed(r.evidence) && r.evidence.length > 1)
      .map(r => ({ text: r.text, days: r.days.length,
        records: sources(r.evidence).map(record => ({ record, next: next(record) })) })),
    marks,
    labels: [...new Set(marks.map(m => m.label).filter(Boolean))],
    inferences: data.inferences.filter(i => backed(i.evidence.map(e => e.id)))
      .map(i => ({ ...i, evidence: i.evidence.map(e => ({ ...e, record: byId.get(e.id) })) })),
  };
}

/** Newest day first; inside a day, in the order it was written. Undated records come last. */
export function byDay(records) {
  const days = new Map();
  for (const r of records) days.set(r.day, [...(days.get(r.day) || []), r]);
  return [...days].sort(([a], [b]) => ((a || "") < (b || "") ? 1 : -1)).map(([day, list]) => ({ day, records: list }));
}

export function search(records, words, passage) {
  const wanted = clean(words).split(" ").filter(Boolean);
  return records.filter(r => (!passage || r.passages.includes(passage))
    && wanted.every(w => clean(r.text).includes(w)));
}
