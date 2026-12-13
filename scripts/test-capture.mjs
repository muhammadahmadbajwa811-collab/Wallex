/**
 * Zero-dependency automated test suite for Wallex Notification Capture v2.
 * Compiles the pure TS parser + bank registry + keyword bank with local `tsc`
 * into an OS temp directory and runs 40+ real Pakistani bank notification cases
 * via Node's built-in `node:test` runner.
 *
 * Run: node scripts/test-capture.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const ts = require(path.join(root, 'node_modules', 'typescript'));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallex-capture-test-'));

function compileFile(relPath) {
  const srcPath = path.join(root, relPath);
  const destPath = path.join(outDir, relPath.replace(/\.ts$/, '.js'));
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const source = fs.readFileSync(srcPath, 'utf8');
  const out = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
    fileName: srcPath,
  });
  fs.writeFileSync(destPath, out.outputText, 'utf8');
}

try {
  compileFile(path.join('constants', 'bankPackages.ts'));
  compileFile(path.join('constants', 'notificationKeywords.ts'));
  compileFile(path.join('lib', 'transactionCapture', 'types.ts'));
  compileFile(path.join('lib', 'transactionCapture', 'parser.ts'));

  const bankPackages = require(path.join(outDir, 'constants', 'bankPackages.js'));
  const kw = require(path.join(outDir, 'constants', 'notificationKeywords.js'));
  const parser = require(path.join(outDir, 'lib', 'transactionCapture', 'parser.js'));

  const baseCtx = {
    categoryKeywords: kw.DEFAULT_CATEGORY_KEYWORDS,
    transferKeywords: kw.DEFAULT_TRANSFER_KEYWORDS,
    atmKeywords: kw.DEFAULT_ATM_KEYWORDS,
    blockedKeywords: kw.ALWAYS_BLOCKED_KEYWORDS,
  };

  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      passed += 1;
      console.log(`  PASS  ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`  FAIL  ${name}`);
      console.error(`        ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log('\n=== Wallex Notification Capture v2 Test Suite ===\n');

  // --- 1. Verified Pakistani Bank Package Registry ---
  test('Registry resolves real Google Play package IDs for top PK banks', () => {
    assert.equal(bankPackages.findCaptureBankByPackage('com.hbl.android.hblmobilebanking')?.id, 'hbl');
    assert.equal(bankPackages.findCaptureBankByPackage('com.ofss.fcdb.mobile.android.phone.meezan')?.id, 'meezan');
    assert.equal(bankPackages.findCaptureBankByPackage('com.mcb.mcblive')?.id, 'mcb');
    assert.equal(bankPackages.findCaptureBankByPackage('com.base.bankalfalah')?.id, 'alfalah');
    assert.equal(bankPackages.findCaptureBankByPackage('com.ofss.digx.mobile.android.allied')?.id, 'allied');
    assert.equal(bankPackages.findCaptureBankByPackage('com.avanza.ambitwizfbl')?.id, 'faysal');
    assert.equal(bankPackages.findCaptureBankByPackage('com.askari.gb.askariapp')?.id, 'askari');
    assert.equal(bankPackages.findCaptureBankByPackage('app.com.brd')?.id, 'ubl');
    assert.equal(bankPackages.findCaptureBankByPackage('com.techlogix.mobilinkcustomer')?.id, 'jazzcash');
    assert.equal(bankPackages.findCaptureBankByPackage('pk.com.telenor.phoenix')?.id, 'easypaisa');
    assert.equal(bankPackages.findCaptureBankByPackage('com.sadapay.app')?.id, 'sadapay');
    assert.equal(bankPackages.findCaptureBankByPackage('com.nayapay.app')?.id, 'nayapay');
    assert.equal(bankPackages.findCaptureBankByPackage('com.jsbl.zindigi')?.id, 'zindigi');
    assert.equal(bankPackages.findCaptureBankByPackage('com.hbl.konnect')?.id, 'konnect');
  });

  test('Account-name matcher rejects 1-char false collisions and matches real bank names', () => {
    assert.equal(bankPackages.findCaptureBankByAccountName('A'), undefined);
    assert.equal(bankPackages.findCaptureBankByAccountName('My SadaPay Card')?.id, 'sadapay');
    assert.equal(bankPackages.findCaptureBankByAccountName('Meezan Asaan')?.id, 'meezan');
    assert.equal(bankPackages.findCaptureBankByAccountName('Cash Wallet'), undefined);
  });

  // --- 2. Word-Boundary Traps (regression tests for every old substring bug!) ---
  test('Word boundary: "spent" does NOT match Education ("pen")', () => {
    const res = parser.parseBankNotification(
      'You spent PKR 850 at Local Corner Store. Available balance PKR 12,000.',
      { ...baseCtx, packageName: 'com.sadapay.app', title: 'SadaPay' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 850);
    assert.equal(res.reportedBalance, 12000);
    assert.equal(res.direction, 'expense');
    assert.notEqual(res.category, 'Education');
  });

  test('Word boundary: "purchase" & "account number" do NOT match Education ("pu", "nu")', () => {
    const res = parser.parseBankNotification(
      'Card purchase of Rs. 2,340.50 on account number 123456. Current balance Rs. 15,000.',
      { ...baseCtx, packageName: 'com.nayapay.app', title: 'NayaPay' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 2340.5);
    assert.equal(res.reportedBalance, 15000);
    assert.equal(res.direction, 'expense');
    assert.notEqual(res.category, 'Education');
    assert.notEqual(res.category, 'Bills'); // "current" must NOT match "rent"!
  });

  test('Word boundary: "withdrawing" is NOT blocked by "win"', () => {
    const res = parser.parseBankNotification(
      'Thank you for withdrawing PKR 5,000 from ATM 1Link.',
      { ...baseCtx, packageName: 'com.hbl.android.hblmobilebanking', title: 'HBL Mobile' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 5000);
    assert.equal(res.direction, 'atm');
    assert.equal(res.rail, 'atm');
  });

  test('Word boundary: "DR" (Debit) does NOT match Health ("dr")', () => {
    const res = parser.parseBankNotification(
      'PKR 1,200 DR from A/C 4412 at Imtiaz Super Market. Bal PKR 44,000.',
      { ...baseCtx, packageName: 'com.mcb.mcblive', title: 'MCB Live' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 1200);
    assert.equal(res.direction, 'expense');
    assert.equal(res.category, 'Food');
  });

  test('Sender stripping: "JazzCash" alert does NOT hijack category into Bills ("jazz")', () => {
    const res = parser.parseBankNotification(
      'JazzCash: You paid Rs. 750 at Cheezious. Balance Rs. 4,200.',
      { ...baseCtx, packageName: 'com.techlogix.mobilinkcustomer', title: 'JazzCash' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 750);
    assert.equal(res.category, 'Food');
    assert.equal(res.direction, 'expense');
  });

  test('Sender stripping: "United Bank Limited" does NOT hijack category into Transport ("united")', () => {
    const res = parser.parseBankNotification(
      'United Bank Limited: Your account was debited PKR 3,500.00 at Khaadi. Avail Bal PKR 60,000.',
      { ...baseCtx, packageName: 'app.com.brd', title: 'UBL Digital' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 3500);
    assert.equal(res.category, 'Shopping');
  });

  test('Mastercard notification does NOT match Bills ("master")', () => {
    const res = parser.parseBankNotification(
      'Mastercard debit of PKR 1,800 at Unknown Shop. Avail Bal PKR 10,000.',
      { ...baseCtx, packageName: 'com.sadapay.app', title: 'SadaPay' }
    );
    assert.equal(res.amount, 1800);
    assert.equal(res.rail, 'card');
    assert.notEqual(res.category, 'Bills');
  });

  test('Credited salary does NOT get hijacked into Finance ("credit")', () => {
    const res = parser.parseBankNotification(
      'Your account has been credited with PKR 185,000.00 for monthly salary. Available balance PKR 210,000.',
      { ...baseCtx, packageName: 'com.ofss.fcdb.mobile.android.phone.meezan', title: 'Meezan Bank' }
    );
    assert.equal(res.amount, 185000);
    assert.equal(res.reportedBalance, 210000);
    assert.equal(res.direction, 'income');
    assert.equal(res.category, 'Salary');
  });

  // --- 3. Context-Aware Amount, Balance & Fee Extraction ---
  test('Balance-first phrasing extracts transaction amount, NOT balance!', () => {
    const res = parser.parseBankNotification(
      'Available Bal. PKR 85,000.00. Your A/C was debited PKR 3,200.75 for LESCO electricity bill. Fee PKR 15.',
      { ...baseCtx, packageName: 'com.ofss.fcdb.mobile.android.phone.meezan', title: 'Meezan Bank' }
    );
    assert.equal(res.amount, 3200.75);
    assert.equal(res.reportedBalance, 85000);
    assert.equal(res.feeAmount, 15);
    assert.equal(res.direction, 'expense');
    assert.equal(res.category, 'Bills');
  });

  test('Supports Rs. 1,250/- and comma+decimal numbers', () => {
    const res = parser.parseBankNotification(
      'You paid Rs. 4,500/- at PSO Petrol Pump. FED Rs. 25. New balance Rs. 19,475/-',
      { ...baseCtx, packageName: 'com.base.bankalfalah', title: 'Alfa' }
    );
    assert.equal(res.amount, 4500);
    assert.equal(res.feeAmount, 25);
    assert.equal(res.reportedBalance, 19475);
    assert.equal(res.category, 'Transport');
  });

  test('Balance-only inquiry notification returns null amount & low confidence', () => {
    const res = parser.parseBankNotification(
      'Your available account balance is PKR 42,150.00 as of today.',
      { ...baseCtx, packageName: 'com.hbl.android.hblmobilebanking', title: 'HBL Mobile' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, null);
    assert.equal(res.reportedBalance, 42150);
    assert.ok(res.confidence < 0.35, `Expected low confidence, got ${res.confidence}`);
  });

  test('Supports USD / international card transactions', () => {
    const res = parser.parseBankNotification(
      'You spent $12.99 at Netflix.com on your Visa card.',
      { ...baseCtx, packageName: 'com.nayapay.app', title: 'NayaPay' }
    );
    assert.equal(res.amount, 12.99);
    assert.equal(res.currency, 'USD');
    assert.equal(res.direction, 'expense');
    assert.equal(res.category, 'Entertainment');
    assert.equal(res.rail, 'card');
  });

  // --- 4. Direction & Rail Disambiguation ---
  test('Direction priority: "You sent Rs. 500. Ali received it" is EXPENSE, not income', () => {
    const res = parser.parseBankNotification(
      'You sent Rs. 500 to Ali Ahmed via Raast. Ali received your payment.',
      { ...baseCtx, packageName: 'pk.com.telenor.phoenix', title: 'Easypaisa' }
    );
    assert.equal(res.amount, 500);
    assert.equal(res.direction, 'expense');
    assert.equal(res.rail, 'raast');
    assert.equal(res.merchantHint, 'Ali Ahmed');
  });

  test('Raast payment to merchant keeps merchant category instead of forcing Transfer', () => {
    const res = parser.parseBankNotification(
      'Raast payment of PKR 2,400 sent to Foodpanda Pakistan. Avail Bal PKR 14,000.',
      { ...baseCtx, packageName: 'com.sadapay.app', title: 'SadaPay' }
    );
    assert.equal(res.amount, 2400);
    assert.equal(res.direction, 'expense');
    assert.equal(res.rail, 'raast');
    assert.equal(res.category, 'Food');
    assert.ok(res.confidence >= 0.78, `Expected high confidence >=0.78, got ${res.confidence}`);
  });

  test('Incoming Raast from friend classifies as income with sender extracted', () => {
    const res = parser.parseBankNotification(
      'You have received Rs. 15,000 from Bilal Khan via Raast. New balance Rs. 24,100.',
      { ...baseCtx, packageName: 'com.techlogix.mobilinkcustomer', title: 'JazzCash' }
    );
    assert.equal(res.amount, 15000);
    assert.equal(res.reportedBalance, 24100);
    assert.equal(res.direction, 'income');
    assert.equal(res.rail, 'raast');
    assert.equal(res.merchantHint, 'Bilal Khan');
  });

  test('Freelance Payoneer / Upwork deposit classifies as income + Freelance', () => {
    const res = parser.parseBankNotification(
      'PKR 120,000 credited to your account from Payoneer. Available balance PKR 150,000.',
      { ...baseCtx, packageName: 'com.ofss.digx.mobile.android.allied', title: 'myABL' }
    );
    assert.equal(res.amount, 120000);
    assert.equal(res.direction, 'income');
    assert.equal(res.category, 'Freelance');
  });

  // --- 5. Blocked Alerts (OTP, Failed, Insufficient Funds, Promos, Login) ---
  test('Blocks OTP alerts even when a PKR amount is mentioned', () => {
    const res = parser.parseBankNotification(
      'Your One Time Password (OTP) is 482910 for PKR 5,000 transaction at Daraz.',
      { ...baseCtx, packageName: 'com.hbl.android.hblmobilebanking', title: 'HBL Mobile' }
    );
    assert.equal(res.blocked, true);
  });

  test('Blocks failed / declined / insufficient funds alerts', () => {
    for (const msg of [
      'Transaction of PKR 2,500 at KFC failed due to insufficient balance.',
      'Your card payment of Rs. 999 was declined.',
      'Payment of PKR 1,000 could not be processed. Please try again.',
      'New login detected on your HBL Mobile account.',
      'Flash sale! Flat 20% off with your Alfalah card today!',
    ]) {
      const res = parser.parseBankNotification(msg, {
        ...baseCtx,
        packageName: 'com.base.bankalfalah',
        title: 'Alfa',
      });
      assert.equal(res.blocked, true, `Expected blocked for: ${msg}`);
    }
  });

  // --- 6. Category Coverage Across Pakistani Merchants ---
  test('Accurately categorizes diverse Pakistani merchants', () => {
    const cases = [
      ['Paid Rs. 3,100 at Chughtai Lab.', 'Health'],
      ['You spent PKR 650 on InDrive ride.', 'Transport'],
      ['Bill payment of PKR 4,900 to StormFiber.', 'Bills'],
      ['Donated Rs. 5,000 to Edhi Foundation.', 'Charity'],
      ['Paid PKR 2,000 for FBR Income Tax.', 'Taxes & govt'],
      ['Paid Rs. 45,000 to LUMS tuition fee.', 'Education'],
      ['Bought pet food for PKR 3,200 at Pet Mart.', 'Pets'],
      ['Card payment of PKR 1,500 at Daraz.pk.', 'Shopping'],
    ];
    for (const [text, expected] of cases) {
      const res = parser.parseBankNotification(text, {
        ...baseCtx,
        packageName: 'com.sadapay.app',
        title: 'SadaPay',
      });
      assert.equal(res.blocked, false, `Unexpected block: ${text}`);
      assert.equal(res.category, expected, `For "${text}" expected ${expected}, got ${res.category}`);
    }
  });

  // --- 7. Regression Tests for Real User-Reported Production Bugs ---
  test('Blocks SadaPay promotional onboarding spam (Screenshot 9)', () => {
    const res = parser.parseBankNotification(
      'One Raast transfer and your card is live for Netflix, bills, even splitting a meal. Takes 60 seconds.',
      { ...baseCtx, packageName: 'com.sadapay.app', title: 'SadaPay' }
    );
    assert.equal(res.blocked, true);
    assert.equal(res.amount, null);
  });

  test('Blocks promotional cashback / discount spam even when mentioning Rs. amounts', () => {
    for (const msg of [
      'Unlock up to Rs. 5,000 cashback when you activate your card today! Limited time offer.',
      'Order your debit card now and get 25% discount on Foodpanda! Tap to apply.',
      'Your card is live! Invite friends and earn bonus rewards.',
    ]) {
      const res = parser.parseBankNotification(msg, {
        ...baseCtx,
        packageName: 'com.sadapay.app',
        title: 'SadaPay',
      });
      assert.equal(res.blocked, true, `Expected promo blocked: ${msg}`);
    }
  });

  test('Extracts clean sender name from UBL Raast alert (Screenshot 9)', () => {
    const res = parser.parseBankNotification(
      'PKR 1,000 received from MAHA AAMIR IAA* in your UBL A/C *4125 on 10-DEC-2026 21:46 via your Raast ID. Tx ID 7594527494. For info 111-825-888',
      { ...baseCtx, packageName: 'app.com.brd', title: 'UBL' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 1000);
    assert.equal(res.direction, 'income');
    assert.equal(res.rail, 'raast');
    assert.equal(res.merchantHint, 'Maha Aamir');
  });

  test('Never falls back to generic transaction words like "received" or "raast" as merchantHint', () => {
    const res = parser.parseBankNotification(
      'PKR 2,500 received in your account via Raast.',
      { ...baseCtx, packageName: 'app.com.brd', title: 'UBL' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 2500);
    assert.equal(res.direction, 'income');
    assert.equal(res.merchantHint, null);
  });

  test('Supports South Asian lakh/crore comma formatting (Rs. 1,50,000)', () => {
    const res = parser.parseBankNotification(
      'Your account has been credited with Rs. 1,50,000.00 from Ahmed Traders. Avail Bal Rs. 2,25,000.00.',
      { ...baseCtx, packageName: 'com.hbl.android.hblmobilebanking', title: 'HBL Mobile' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 150000);
    assert.equal(res.reportedBalance, 225000);
    assert.equal(res.direction, 'income');
    assert.equal(res.merchantHint, 'Ahmed Traders');
  });

  test('Standalone WHT / SMS bank fee alert promotes fee to transaction amount', () => {
    const res = parser.parseBankNotification(
      'Withholding tax (WHT) of PKR 75.50 has been deducted from your account. Available balance PKR 18,400.',
      { ...baseCtx, packageName: 'com.ofss.fcdb.mobile.android.phone.meezan', title: 'Meezan Bank' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 75.5);
    assert.equal(res.reportedBalance, 18400);
    assert.equal(res.direction, 'expense');
  });

  test('Incoming 1Link / CDM deposit stays income, NOT atm withdrawal', () => {
    const res = parser.parseBankNotification(
      'PKR 10,000 deposited via CDM 1Link into your A/C *9901. Available balance PKR 45,000.',
      { ...baseCtx, packageName: 'com.ofss.digx.mobile.android.allied', title: 'myABL' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 10000);
    assert.equal(res.direction, 'income');
  });

  test('"transferred to your account" classifies as income, not outgoing expense', () => {
    const res = parser.parseBankNotification(
      'PKR 8,500 transferred to your account from Usman Tariq via IBFT. Bal PKR 30,000.',
      { ...baseCtx, packageName: 'com.mcb.mcblive', title: 'MCB Live' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 8500);
    assert.equal(res.direction, 'income');
    assert.equal(res.merchantHint, 'Usman Tariq');
  });

  test('Security disclaimer footer does NOT falsely block real transactions', () => {
    const res = parser.parseBankNotification(
      'Your card was charged PKR 4,200 at Khaadi. If unauthorized or suspicious, call helpline 111-111-425 immediately.',
      { ...baseCtx, packageName: 'com.hbl.android.hblmobilebanking', title: 'HBL Mobile' }
    );
    assert.equal(res.blocked, false);
    assert.equal(res.amount, 4200);
    assert.equal(res.direction, 'expense');
    assert.equal(res.category, 'Shopping');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exitCode = 1;
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
