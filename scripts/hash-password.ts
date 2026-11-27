import readline from 'node:readline';
import crypto from 'node:crypto';
import { hashPassword } from '../server/auth/password';

async function readPasswordFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    process.stdout.write('Parola girin (ekrana yazılmaz): ');
  }
  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });
  for await (const line of rl) {
    const trimmed = line.replace(/\r?\n$/, '');
    if (trimmed.length > 0) {
      rl.close();
      return trimmed;
    }
  }
  throw new Error('Stdin üzerinden parola alınamadı.');
}

async function main() {
  const pwd = await readPasswordFromStdin();
  const hash = await hashPassword(pwd);
  const suggestedSecret = crypto.randomBytes(32).toString('hex');
  console.log('\nAPP_PASSWORD_HASH=' + hash);
  console.log('SESSION_SECRET=' + suggestedSecret);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
