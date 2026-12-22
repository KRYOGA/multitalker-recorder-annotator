// Participant IDs are exactly three letters, stored in capitals (e.g. ABC). The server checks the same rule.
export const isParticipantId = (s) => /^[A-Z]{3}$/.test(s || "");
export const cleanParticipantId = (s) => String(s || "").replace(/[^A-Za-z]+/g, "").toUpperCase().slice(0, 3);

// "Center", "LAV" and "AI" mean the special devices; "Ai" stays a person's name (clean_label in server.py).
export const roleLabel = (l) => /^(center|lav)$/i.test(l) || /^AI([-_0-9][A-Za-z0-9_-]*)?$/.test(l) ? l.toLowerCase() : l;
