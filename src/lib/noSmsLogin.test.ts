import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Décision 4 (docs/business/DECISIONS_JURIDIQUES.md §9) : login SMS différé ; le SMS ne servira
// qu'à la vérification du numéro ou aux notifications, jamais comme facteur unique ; email + TOTP
// restent la référence. Garde-fou : aucun parcours ne promet de code par SMS, et aucun fournisseur
// SMS ni champ de code SMS n'entre dans le projet sans revenir sur cette décision.

const root = process.cwd();

function files(dir: string, exts: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, exts));
    else if (exts.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** Un code (de connexion, de vérification, à usage unique) annoncé comme envoyé par SMS. */
const SMS_CODE = /\b(code|otp|mot de passe|connexion|connecter|identifiez|authentification)\b[^.\n]{0,60}\bsms\b|\bsms\b[^.\n]{0,60}\b(code|otp|connexion|connecter|authentification)\b/i;

describe('Décision 4 : pas de login par SMS', () => {
  it('aucun texte de l’application ni email ne promet un code par SMS', () => {
    const sources = [
      ...files(join(root, 'src'), /\.(tsx?|html)$/),
      ...files(join(root, 'server', 'src'), /\.ts$/),
      ...files(join(root, 'public'), /\.(js|html|json|webmanifest)$/),
      join(root, 'index.html'),
    ];
    const offenders = sources.flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${relative(root, path)}:${i + 1}` }))
        .filter(({ line }) => SMS_CODE.test(line))
        .map(({ at, line }) => `${at}  ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('le garde-fou reconnaît bien une promesse de code SMS', () => {
    expect(SMS_CODE.test('Saisissez le code reçu par SMS')).toBe(true);
    expect(SMS_CODE.test('Recevoir un SMS de connexion')).toBe(true);
    // Le canal « SMS » du constat de non-présentation est une déclaration de l'hôte.
    expect(SMS_CODE.test('Vous déclarez avoir envoyé un SMS au cycliste.')).toBe(false);
  });

  it('aucun fournisseur SMS ni champ de code SMS', () => {
    const deps = (p: string) => {
      const pkg = JSON.parse(readFileSync(join(root, p), 'utf8'));
      return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    };
    const providers = /twilio|vonage|nexmo|messagebird|plivo|sinch|textmagic|@aws-sdk\/client-sns/i;
    expect([...deps('package.json'), ...deps('server/package.json')].filter((d) => providers.test(d))).toEqual([]);
    const schema = readFileSync(join(root, 'server', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).not.toMatch(/sms_?code|smsCode|otp_?code|otpCode/i);
  });
});
