/**
 * Credential apps, password managers, wallets, and macOS/OS authentication prompts (including
 * localized names). Computer use may not touch them and no picture of the screen may show them.
 */
const SENSITIVE_APP_PATTERNS: ReadonlyArray<RegExp> = [
  /pass(?:word|wd)/i,
  /1password|onepassword|agilebits/i,
  /keychain/i,
  /bitwarden/i,
  /dashlane/i,
  /lastpass/i,
  /keepass/i,
  /enpass/i,
  /proton\s*pass/i,
  /wallet/i,
  /payment/i,
  /securityagent/i,
  /coreautha/i,
  /localauthentication/i,
  /ticket[\s-]?viewer/i,
  /netauthagent/i,
  /escrowsecurity/i,
  /keychain\s*circle/i,
];

const LOCALIZED_CREDENTIAL_NAMES: ReadonlyArray<string> = [
  "Пароли",
  "Passwörter",
  "Mots de passe",
  "Contraseñas",
  "Senhas",
  "Wachtwoorden",
  "Salasanat",
  "Parolalar",
  "Hasła",
  "パスワード",
  "密码",
  "密碼",
  "암호",
  "Связка ключей",
  "Schlüsselbundverwaltung",
  "Trousseau d’accès",
  "Acceso a Llaveros",
  "Acesso às Chaves",
  "Sleutelhangertoegang",
  "Avainnippu",
  "Anahtar Zinciri Erişimi",
  "Dostęp do pęku kluczy",
  "キーチェーンアクセス",
  "钥匙串访问",
  "鑰匙圈存取",
  "키체인 접근",
];

export const SENSITIVE_APP_RULE_COUNT =
  SENSITIVE_APP_PATTERNS.length + LOCALIZED_CREDENTIAL_NAMES.length;

export function matchSensitiveApp(appNameOrBundleId: string): string | null {
  const normalized = appNameOrBundleId.trim();
  if (normalized === "") return null;
  for (const pattern of SENSITIVE_APP_PATTERNS) {
    if (pattern.test(normalized)) {
      return `Access to "${normalized}" is blocked because it matches a sensitive credential/auth app rule.`;
    }
  }
  const lower = normalized.toLowerCase();
  for (const localized of LOCALIZED_CREDENTIAL_NAMES) {
    if (lower.includes(localized.toLowerCase())) {
      return `Access to "${normalized}" is blocked because it matches a localized system credential app.`;
    }
  }
  return null;
}
