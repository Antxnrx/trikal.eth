import { fetchPoolSnapshot } from './market.js';
import { predict } from './predictor.js';
import { commit } from './committer.js';

const WINDOW_SECONDS = 10;
const CYCLES = 5;

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const bar = '━'.repeat(60);

function dirColor(dir: string): string {
  if (dir === 'UP') return green('UP ↑');
  if (dir === 'DOWN') return red('DOWN ↓');
  return yellow('FLAT →');
}

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

async function runCycle(cycleNum: number) {
  console.log(`\n${bar}`);
  console.log(bold(` TRIKAL.ETH  —  Cycle #${cycleNum}`));
  console.log(dim(` ${new Date().toISOString()}`));
  console.log(bar);

  // 1. Read market
  process.stdout.write('\n  📊 Fetching pool state...');
  const snapshot = await fetchPoolSnapshot();
  console.log(' done');
  console.log(`     HBAR/USD:   ${bold('$' + snapshot.price.toFixed(5))}`);
  console.log(`     24h change: ${snapshot.change24h >= 0 ? green('+' + snapshot.change24h.toFixed(2) + '%') : red(snapshot.change24h.toFixed(2) + '%')}`);
  console.log(`     Volume:     $${(snapshot.volume24h / 1_000_000).toFixed(1)}M`);
  console.log(`     Buy press:  ${snapshot.buyPressure.toFixed(2)}`);

  // 2. Predict
  process.stdout.write('\n  🤔 Asking Claude to predict...');
  const prediction = await predict(snapshot);
  console.log(' done');
  console.log(`     Direction:  ${dirColor(prediction.direction)}`);
  console.log(`     Confidence: ${bold(Math.round(prediction.confidence * 100) + '%')}`);
  console.log(dim(`     Reasoning:  ${prediction.reasoning}`));

  // 3. Commit
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  process.stdout.write('\n  🔒 Committing to Hedera HCS...');
  const { record, reveal } = await commit(prediction, nonce);
  console.log(' done');
  console.log(`     Hash:   ${dim(record.hash?.slice(0, 20) + '...')}`);
  console.log(`     Topic:  ${record.topicId}`);
  if (!record.mock) {
    console.log(`     Seq:    #${record.commitSeq}`);
    console.log(`     ${cyan('HashScan: ' + record.hashscanUrl)}`);
  } else {
    console.log(dim(`     (mock mode — add Hedera creds to .env for real HCS)`));
  }

  // 4. Wait
  process.stdout.write(`\n  ⏳ Prediction window open (${WINDOW_SECONDS}s)...`);
  for (let i = WINDOW_SECONDS; i > 0; i--) {
    process.stdout.write(` ${i}`);
    await sleep(1000);
  }
  console.log();

  // 5. Observe outcome
  process.stdout.write('\n  📈 Checking outcome...');
  const outcome = await fetchPoolSnapshot();
  const delta = ((outcome.price - snapshot.price) / snapshot.price) * 100;
  const actualDir = delta > 0.001 ? 'UP' : delta < -0.001 ? 'DOWN' : 'FLAT';
  console.log(' done');
  console.log(`     Price now:  $${outcome.price.toFixed(5)}`);
  console.log(`     Change:     ${delta >= 0 ? green('+' + delta.toFixed(4) + '%') : red(delta.toFixed(4) + '%')}`);
  console.log(`     Direction:  ${dirColor(actualDir)}`);

  const correct = prediction.direction === actualDir;
  console.log(`\n     Result: ${correct ? green('✓ CORRECT') : red('✗ WRONG')}`);

  // 6. Reveal
  process.stdout.write('\n  🔓 Revealing on HCS...');
  const finalRecord = await reveal();
  console.log(' done');
  if (!finalRecord.mock) {
    console.log(`     Seq: #${finalRecord.revealSeq}`);
    console.log(`     ${cyan('HashScan: ' + finalRecord.hashscanUrl)}`);
    console.log(dim('     Commit and reveal now visible on-chain ↑'));
  }

  return correct;
}

async function main() {
  console.clear();
  console.log(bold('\n  trikal.eth — Temporal Offset Trading Agent'));
  console.log(dim('  Past. Present. Future.'));
  console.log(dim(`\n  Hedera creds: ${process.env.HEDERA_ACCOUNT_ID ? '✓ real HCS' : '✗ mock mode'}`));
  console.log(dim(`  Groq LLM:     ${process.env.GROQ_API_KEY ? '✓ ready' : '✗ GROQ_API_KEY missing'}`));

  if (!process.env.GROQ_API_KEY) {
    console.error(red('\n  Error: GROQ_API_KEY not set. Get a free key at console.groq.com → add to .env\n'));
    process.exit(1);
  }

  let correct = 0;
  for (let i = 1; i <= CYCLES; i++) {
    const hit = await runCycle(i);
    if (hit) correct++;
    if (i < CYCLES) await sleep(2000);
  }

  console.log(`\n${bar}`);
  console.log(bold(' SESSION RESULTS'));
  console.log(bar);
  console.log(`  Cycles:    ${CYCLES}`);
  console.log(`  Correct:   ${correct}`);
  console.log(`  Accuracy:  ${bold(Math.round((correct / CYCLES) * 100) + '%')}`);
  console.log(dim('\n  Note: 10s window is too short for meaningful alpha. This is proof-of-concept.'));
  console.log(dim('  The on-chain commit-reveal is the verifiable part — not the P&L.\n'));
}

main().catch((e) => {
  console.error(red('\n  Error: ' + e.message));
  process.exit(1);
});
