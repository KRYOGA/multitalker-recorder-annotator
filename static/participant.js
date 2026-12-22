// Participant IDs are exactly three letters, stored in capitals (e.g. ABC). The server checks the same rule.
export const isParticipantId = (s) => /^[A-Z]{3}$/.test(s || "");
export const cleanParticipantId = (s) => String(s || "").replace(/[^A-Za-z]+/g, "").toUpperCase().slice(0, 3);
