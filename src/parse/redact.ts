const patterns: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /sk-[A-Za-z0-9]{20,}/g, replacement: "sk-REDACTED" },
  { regex: /AKIA[0-9A-Z]{16}/g, replacement: "AKIAREDACTED" },
  { regex: /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, replacement: "<PRIVATE_KEY_REDACTED>" },
  { regex: /password\s*[:=]\s*[^\s]+/gi, replacement: "password=REDACTED" },
  { regex: /api[_-]?key\s*[:=]\s*[^\s]+/gi, replacement: "api_key=REDACTED" },
  { regex: /token\s*[:=]\s*[^\s]+/gi, replacement: "token=REDACTED" },
  { regex: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, replacement: "EMAIL_REDACTED" }
];

const urlPattern = /https?:\/\/[\w\-._~:/?#[\]@!$&'()*+,;=%]+/gi;

export function redactText(
  text: string,
  opts: { redactUrls?: boolean; redactSecrets?: boolean } = {}
): string {
  if (opts.redactSecrets === false) return text;
  let out = text;
  for (const { regex, replacement } of patterns) {
    out = out.replace(regex, replacement);
  }
  if (opts.redactUrls) {
    out = out.replace(urlPattern, "URL_REDACTED");
  }
  return out;
}
