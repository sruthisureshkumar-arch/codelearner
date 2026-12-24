const axios     = require('axios');
const { spawn } = require('child_process');
const fs        = require('fs');
const path      = require('path');
const os        = require('os');
const Submission = require('../models/Submission');
const Question   = require('../models/Question');
const Session    = require('../models/Session');
const Grade      = require('../models/Grade');
const Enrollment = require('../models/Enrollment');

// Sort helper — compares roll numbers "naturally" so "21CS002" < "21CS010"
// (splits into chunks of digits/non-digits and compares digit chunks numerically).
function compareRollNumbers(a = '', b = '') {
  const chunk = s => String(s).match(/\d+|\D+/g) || [];
  const ca = chunk(a), cb = chunk(b);
  const len = Math.max(ca.length, cb.length);
  for (let i = 0; i < len; i++) {
    const x = ca[i] || '', y = cb[i] || '';
    if (x === y) continue;
    const xNum = /^\d+$/.test(x), yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff;
    } else {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

// Use local Judge0 if JUDGE0_URL is set in .env, otherwise fall back to hosted
const JUDGE0_URL = process.env.JUDGE0_URL || 'https://ce.judge0.com/submissions?base64_encoded=false&wait=true';

// Judge0 language IDs
const JUDGE0_LANG = {
  python:     71,   // Python 3.8.1
  javascript: 63,   // Node.js 12.14.0
  c:          50,   // C (GCC 9.2.0)
  cpp:        54,   // C++ (GCC 9.2.0)
  java:       62,   // Java (OpenJDK 13.0.1) — class MUST be named Main (enforced below)
  csharp:     51,   // C# (Mono 6.6.0)
  ruby:       72,   // Ruby 2.7.0
  sql:        82,   // SQLite (3.27.2)
};

// ── MIPS execution via local SPIM ──
function runMips(code, stdin = '') {
  return new Promise((resolve) => {
    const tmpFile = path.join(os.tmpdir(), `mips_${Date.now()}_${Math.random().toString(36).slice(2)}.asm`);
    fs.writeFileSync(tmpFile, code);

    let stdout = '';
    let stderr = '';
    const proc = spawn('spim', ['-f', tmpFile], { timeout: 10000 });

    proc.stdin.write(stdin || '');
    proc.stdin.end();
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    const cleanup = () => { try { fs.unlinkSync(tmpFile); } catch (_) {} };

    proc.on('close', (code, signal) => {
      cleanup();

      // Process killed by the 10s timeout (infinite loop, etc.)
      if (signal) {
        return resolve({ output: null, error: `MIPS program timed out or was killed (${signal}).` });
      }

      // Strip SPIM header lines — both macOS and Linux SPIM emit a header block
      // ending with a "Loaded:" line. If none found, also strip the common
      // "SPIM Version..." / "Copyright" / "All Rights Reserved" preamble lines.
      const lines = stdout.split('\n');
      const lastLoaded = lines.reduce((acc, l, i) => l.startsWith('Loaded:') ? i : acc, -1);
      let clean;
      if (lastLoaded !== -1) {
        clean = lines.slice(lastLoaded + 1).join('\n').trim();
      } else {
        // Linux SPIM may not print "Loaded:" — strip known header patterns instead
        const firstContent = lines.findIndex(l =>
          l.trim() &&
          !/^SPIM\s/i.test(l) &&
          !/^Copyright/i.test(l) &&
          !/^All Rights/i.test(l) &&
          !/^See the file/i.test(l) &&
          !/^\s*$/.test(l)
        );
        clean = lines.slice(firstContent === -1 ? 0 : firstContent).join('\n').trim();
      }

      // SPIM prints assembly/runtime errors in stdout prefixed with "spim:",
      // and sometimes as "Exception occurred ..." lines.
      const spimErr = lines.find(l => /^spim:/i.test(l) || /^exception occurred/i.test(l));
      if (spimErr) {
        return resolve({ output: clean || null, error: spimErr.trim() });
      }

      // Surface anything written to stderr as an error too.
      if (stderr && stderr.trim()) {
        return resolve({ output: clean || null, error: stderr.trim() });
      }

      resolve({ output: clean, error: null });
    });

    proc.on('error', (err) => {
      cleanup();
      if (err.code === 'ENOENT') {
        resolve({ output: null, error: 'SPIM is not installed on the server. Run: sudo apt install spim  (or brew install spim on macOS)' });
      } else {
        resolve({ output: null, error: err.message });
      }
    });
  });
}

// ── Flex/Lex execution via local flex + gcc ──
function runFlex(code, stdin = '') {
  return new Promise((resolve) => {
    const tag = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const tmpDir  = path.join(os.tmpdir(), `flex_${tag}`);
    const lexFile = path.join(tmpDir, 'program.l');
    const cFile   = path.join(tmpDir, 'lex.yy.c');
    const outFile = path.join(tmpDir, 'program');

    const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true }); } catch (_) {} };

    try { fs.mkdirSync(tmpDir, { recursive: true }); }
    catch (e) { return resolve({ output: null, error: e.message }); }

    fs.writeFileSync(lexFile, code);

    // Step 1: flex → lex.yy.c
    const flex = spawn('flex', ['-o', cFile, lexFile]);
    let flexErr = '';
    flex.stderr.on('data', d => { flexErr += d.toString(); });

    flex.on('error', (err) => {
      cleanup();
      if (err.code === 'ENOENT') {
        resolve({ output: null, error: 'flex is not installed on the server. Run: sudo apt install flex  (or brew install flex on macOS)' });
      } else {
        resolve({ output: null, error: err.message });
      }
    });

    flex.on('close', (flexCode) => {
      if (flexCode !== 0) {
        cleanup();
        return resolve({ output: null, error: flexErr.trim() || 'flex: compilation error.' });
      }

      // Step 2: gcc lex.yy.c → binary  (%option noyywrap avoids needing -lfl)
      const gcc = spawn('gcc', [cFile, '-o', outFile]);
      let gccErr = '';
      gcc.stderr.on('data', d => { gccErr += d.toString(); });

      gcc.on('error', (err) => {
        cleanup();
        resolve({ output: null, error: err.code === 'ENOENT' ? 'gcc is not installed.' : err.message });
      });

      gcc.on('close', (gccCode) => {
        if (gccCode !== 0) {
          cleanup();
          return resolve({ output: null, error: gccErr.trim() || 'gcc: compilation error.' });
        }

        // Step 3: run the binary
        const proc = spawn(outFile, [], { timeout: 10000 });
        let stdout = '', stderr = '';
        proc.stdin.write(stdin || '');
        proc.stdin.end();
        proc.stdout.on('data', d => { stdout += d.toString(); });
        proc.stderr.on('data', d => { stderr += d.toString(); });

        proc.on('close', (_, signal) => {
          cleanup();
          if (signal) return resolve({ output: null, error: `Program timed out or was killed (${signal}).` });
          if (stderr.trim()) return resolve({ output: stdout.trim() || null, error: stderr.trim() });
          resolve({ output: stdout.trim(), error: null });
        });

        proc.on('error', (err) => { cleanup(); resolve({ output: null, error: err.message }); });
      });
    });
  });
}

// ── Local execution (no network) for common languages ──
// Used before Judge0 so the app keeps working when the public Judge0 is down.
// Set LOCAL_RUNNER=off in .env to always use Judge0. If a tool (sqlite3,
// python3, node, cc, c++) is not installed, we silently fall back to Judge0.
// NOTE: this runs student code directly on the host with only a time limit —
// fine for a localhost demo; use a sandbox (self-hosted Judge0) for real exams.
const LOCAL_ENABLED = process.env.LOCAL_RUNNER !== 'off';
const LOCAL_LANGS   = ['sql', 'python', 'javascript', 'c', 'cpp'];

function execLocal(cmd, args, { stdin = '', cwd, timeout = 10000 } = {}) {
  return new Promise((resolve) => {
    let stdout = '', stderr = '';
    const proc = spawn(cmd, args, { cwd, timeout });
    proc.stdout.on('data', d => { if (stdout.length < 1e6) stdout += d.toString(); });
    proc.stderr.on('data', d => { if (stderr.length < 1e6) stderr += d.toString(); });
    proc.stdin.on('error', () => {});
    proc.stdin.write(stdin || '');
    proc.stdin.end();
    proc.on('error', err => resolve({ missing: err.code === 'ENOENT', spawnError: err.message }));
    proc.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

// Returns { output, error }, or null if the needed tool is not installed.
async function runLocal(language, source, stdin = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run_'));
  try {
    let r;
    if (language === 'sql') {
      r = await execLocal('sqlite3', ['-batch', ':memory:'], { stdin: source, cwd: dir });
    } else if (language === 'python') {
      fs.writeFileSync(path.join(dir, 'main.py'), source);
      r = await execLocal('python3', ['main.py'], { stdin, cwd: dir });
    } else if (language === 'javascript') {
      fs.writeFileSync(path.join(dir, 'main.js'), source);
      r = await execLocal('node', ['main.js'], { stdin, cwd: dir });
    } else if (language === 'c' || language === 'cpp') {
      const file = language === 'c' ? 'main.c' : 'main.cpp';
      fs.writeFileSync(path.join(dir, file), source);
      const cc = await execLocal(language === 'c' ? 'cc' : 'c++', [file, '-o', 'main', '-lm'], { cwd: dir, timeout: 20000 });
      if (cc.missing) return null;
      if (cc.code !== 0) return { output: null, error: (cc.stderr || cc.spawnError || 'Compilation failed.').trim() };
      r = await execLocal('./main', [], { stdin, cwd: dir });
    }
    if (!r || r.missing) return null;
    if (r.spawnError) return { output: null, error: r.spawnError };
    if (r.signal) return { output: null, error: `Program timed out or was killed (${r.signal}).` };
    if (r.stderr && r.stderr.trim()) return { output: (r.stdout || '').trim() || null, error: r.stderr.trim() };
    return { output: (r.stdout || '').trim(), error: null };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

// ── Lex + Yacc: scanner.l (flex) + parser.y (bison -y) + gcc ──
// The editor stores both files in one string, separated by this marker line.
const LEXYACC_MARK = /^[ \t]*\/\/={3,}YACC={3,}[ \t]*\r?$/m;
function splitLexYacc(code) {
  const m = LEXYACC_MARK.exec(code || '');
  if (!m) return { lex: code || '', yacc: '' };
  return { lex: code.slice(0, m.index), yacc: code.slice(m.index + m[0].length) };
}

// Run a build tool; resolves { code, err, missing }.
function runTool(cmd, args, cwd, timeout = 20000) {
  return new Promise((resolve) => {
    let err = '';
    let p;
    try { p = spawn(cmd, args, { cwd, timeout }); }
    catch (e) { return resolve({ code: -1, err: e.message }); }
    p.stderr.on('data', d => { err += d.toString(); });
    p.stdout.on('data', d => { err += d.toString(); });
    p.on('error', (e) => resolve({ code: -1, err: e.message, missing: e.code === 'ENOENT' }));
    p.on('close', (c) => resolve({ code: c, err }));
  });
}

async function runLexYacc(code, stdin = '') {
  const { lex, yacc } = splitLexYacc(code);
  if (!lex.trim()) return { output: null, error: 'The Lex file (scanner.l) is empty.' };
  if (!yacc.trim()) return { output: null, error: 'The Yacc file (parser.y) is empty.' };

  const tmpDir = path.join(os.tmpdir(), `lexyacc_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true }); } catch (_) {} };
  try { fs.mkdirSync(tmpDir, { recursive: true }); }
  catch (e) { return { output: null, error: e.message }; }

  try {
    fs.writeFileSync(path.join(tmpDir, 'scanner.l'), lex);
    fs.writeFileSync(path.join(tmpDir, 'parser.y'), yacc);
    // Weak fallback so labs that forget yywrap() (or use -ll) still link.
    fs.writeFileSync(path.join(tmpDir, 'stub.c'), 'int yywrap(void) __attribute__((weak));\nint yywrap(void) { return 1; }\n');

    // 1. yacc: bison in yacc mode → y.tab.c + y.tab.h (what labs #include)
    let r = await runTool('bison', ['-y', '-d', '-o', 'y.tab.c', 'parser.y'], tmpDir);
    if (r.missing) return { output: null, error: 'bison is not installed on the server. Run: brew install bison  (or sudo apt install bison)' };
    if (r.code !== 0) return { output: null, error: 'Yacc (parser.y) error:\n' + (r.err.trim() || 'bison failed.') };

    // 2. lex: flex → lex.yy.c
    r = await runTool('flex', ['-o', 'lex.yy.c', 'scanner.l'], tmpDir);
    if (r.missing) return { output: null, error: 'flex is not installed on the server. Run: brew install flex  (or sudo apt install flex)' };
    if (r.code !== 0) return { output: null, error: 'Lex (scanner.l) error:\n' + (r.err.trim() || 'flex failed.') };

    // 3. gcc both generated files together
    r = await runTool('gcc', ['-w', '-Wno-error=implicit-function-declaration', '-Wno-error=int-conversion',
      'lex.yy.c', 'y.tab.c', 'stub.c', '-o', 'program', '-lm'], tmpDir);
    if (r.missing) return { output: null, error: 'gcc is not installed.' };
    if (r.code !== 0) return { output: null, error: 'C compile error:\n' + (r.err.trim() || 'gcc failed.') };

    // 4. run the parser on the test input
    return await new Promise((resolve) => {
      const proc = spawn(path.join(tmpDir, 'program'), [], { cwd: tmpDir, timeout: 10000 });
      let stdout = '';
      proc.stdout.on('data', d => { stdout += d.toString(); });
      proc.stderr.on('data', () => {});   // yyerror() writes here; not a failure
      proc.stdin.on('error', () => {});
      proc.stdin.write(stdin || '');
      proc.stdin.end();
      proc.on('close', (_, signal) => {
        if (signal) return resolve({ output: null, error: `Program timed out or was killed (${signal}).` });
        resolve({ output: stdout.trim(), error: null });
      });
      proc.on('error', (e) => resolve({ output: null, error: e.message }));
    });
  } finally {
    cleanup();
  }
}

// Run code for a single test case via Judge0 (or SPIM for MIPS)
async function runCode(language, code, stdin = '', appendSql = '') {
  if (language === 'lexyacc') {
    return runLexYacc(code, stdin);
  }

  // MIPS → run locally via SPIM
  if (language === 'mips') {
    return runMips(code, stdin);
  }

  // Flex/Lex → compile and run locally
  if (language === 'flex') {
    return runFlex(code, stdin);
  }

  const langId = JUDGE0_LANG[language];
  if (!langId) {
    return { output: null, error: `Language "${language}" is not supported.` };
  }

  // SQLite (Judge0) ignores stdin — it only executes source_code.
  // For SQL questions:
  //   - testCase.input   → prepended before student code (e.g. CREATE TABLE + INSERT)
  //   - testCase.appendSql → appended after student code (e.g. INSERT + DELETE + SELECT)
  // This is passed in via the stdin/appendSql parameters.
  let sourceCode = code;
  let stdinValue = stdin || '';

  // Java: Judge0 saves the file as Main.java — class MUST be named Main
  if (language === 'java') {
    sourceCode = sourceCode.replace(/public\s+class\s+(?!Main\b)\w+/g, 'public class Main');
  }

  if (language === 'sql') {
    const parts = [];
    if (stdinValue.trim()) parts.push(stdinValue.trim());
    parts.push(code);
    if (appendSql && appendSql.trim()) parts.push(appendSql.trim());
    sourceCode = parts.join('\n\n');
    stdinValue = '';
  }

  // Prefer local execution; falls through to Judge0 if the tool isn't installed
  if (LOCAL_ENABLED && LOCAL_LANGS.includes(language)) {
    try {
      const local = await runLocal(language, sourceCode, stdinValue);
      if (local) return local;
    } catch (e) {
      console.warn('Local runner failed, falling back to Judge0:', e.message);
    }
  }

  try {
    const payload = {
      source_code: sourceCode,
      language_id: langId,
      stdin:       stdinValue,
      cpu_time_limit: 5,
      memory_limit:   128000,
    };
    const reqOpts = { headers: { 'Content-Type': 'application/json' }, timeout: 15000 };

    // Retry on transient gateway errors (502/503/504) — the public Judge0 is flaky
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await axios.post(JUDGE0_URL, payload, reqOpts);
        break;
      } catch (e) {
        const st = e.response && e.response.status;
        if (attempt < 2 && [502, 503, 504].includes(st)) {
          console.warn(`Judge0 returned ${st}, retrying (${attempt + 1}/2)…`);
          await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
          continue;
        }
        throw e;
      }
    }

    // Judge0 rate limit — don't silently fail with a 0 score
    if (res.status === 429) {
      return { output: null, error: 'Judge0 rate limit reached — too many submissions at once. Please try again in a few seconds.' };
    }

    const { stdout, stderr, compile_output, status } = res.data;

    // Compilation error
    if (compile_output && compile_output.trim()) {
      return { output: null, error: compile_output.trim() };
    }
    // Runtime error
    if (stderr && stderr.trim()) {
      return { output: null, error: stderr.trim() };
    }
    // Time limit / other status errors
    if (status && status.id > 3) {
      return { output: null, error: status.description };
    }
    return { output: (stdout || '').trim(), error: null };
  } catch (err) {
    // Axios throws on non-2xx — catch 429 here too
    if (err.response && err.response.status === 429) {
      return { output: null, error: 'Judge0 rate limit reached — too many submissions at once. Please try again in a few seconds.' };
    }
    if (err.code === 'ECONNABORTED') {
      return { output: null, error: 'Code execution timed out. Check your code for infinite loops.' };
    }
    if (err.response && [502, 503, 504].includes(err.response.status)) {
      console.error(`Judge0 unavailable (${err.response.status}) at ${JUDGE0_URL}`);
      return { output: null, error: 'The code execution service is temporarily unavailable. Please click Run again in a few seconds.' };
    }
    return { output: null, error: err.message };
  }
}

// POST /api/submissions  — run code + save submission
exports.submitCode = async (req, res) => {
  try {
    const { questionId, courseId, language } = req.body;
    // Identity comes from the authenticated JWT, not the request body,
    // so a student can't submit code under another student's name.
    const studentId = req.user.name;
    const studentUsername = req.user.username;
    let code = req.body.code;
    if (!questionId || !language || !code) {
      return res.status(400).json({ error: 'questionId, language and code are required.' });
    }

    const question = await Question.findById(questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    // Block submissions to closed sessions (students only — teachers can always submit)
    if (req.user.role === 'student') {
      const session = await Session.findOne({ questions: questionId, courseId: (courseId || question.courseId || '').toUpperCase() });
      if (session && !session.isActive) {
        return res.status(403).json({ error: 'This session is closed. Submissions are no longer accepted.' });
      }
    }

    // Enforce maxAttempts limit (0 = unlimited)
    if (question.maxAttempts > 0) {
      const attemptCount = await Submission.countDocuments({ questionId, studentUsername });
      if (attemptCount >= question.maxAttempts) {
        return res.status(403).json({ error: `Maximum attempts (${question.maxAttempts}) reached for this question.` });
      }
    }

    // Which languages may this question be solved in?
    // Primary language + any extra variants. Legacy questions with no language
    // set accept anything.
    const variant = (question.variants || []).find(v => v.language === language);
    if (question.language && language !== question.language && !variant) {
      const allowed = [question.language, ...(question.variants || []).map(v => v.language)];
      return res.status(400).json({ error: `This question can only be solved in: ${allowed.join(', ')}.` });
    }

    // Combine driver pre-code + student code + driver post-code (LeetCode-style).
    // Use the language-specific driver code when solving in an extra language.
    const useVariant = variant && language !== question.language;
    // SQL never uses driver code (table setup comes from the test cases).
    const noDriver = language === 'sql' || language === 'lexyacc';
    const pre  = noDriver ? '' : ((useVariant ? variant.driverPreCode  : question.driverPreCode)  || '').trim();
    const post = noDriver ? '' : ((useVariant ? variant.driverPostCode : question.driverPostCode) || '').trim();
    if (pre || post) {
      code = [pre, code, post].filter(Boolean).join('\n');
    }

    // Look up this student's roll number for the course (if enrolled)
    let rollNumber = '';
    try {
      const enrollment = await Enrollment.findOne({
        studentUsername: (studentUsername || '').toLowerCase(),
        courseCode: (courseId || question.courseId || '').toUpperCase(),
      });
      if (enrollment) rollNumber = enrollment.rollNumber || '';
    } catch (_) { /* ignore lookup errors */ }

    const testCases = question.testCases || [];
    const testResults = [];
    let totalPassed = 0;
    let executionError = null;

    if (testCases.length === 0) {
      // No test cases configured for this question — just run the code and
      // show the raw output. There's nothing to compare against, so this is
      // NOT a pass/fail verdict (passed: null), and it isn't scored/graded.
      const { output, error } = await runCode(language, code, '');
      executionError = error;
      testResults.push({
        label: 'Output (no test cases configured)',
        input: '',
        expectedOutput: '',
        actualOutput: output || '',
        passed: null,
        isHidden: false,
      });
    } else {
      for (const tc of testCases) {
        const { output, error } = await runCode(language, code, tc.input, tc.appendSql || '');
        if (error && !executionError) executionError = error;
        const actual = output || '';
        const expected = (tc.expectedOutput || '').trim();
        const passed = !error && actual === expected;
        if (passed) totalPassed++;
        testResults.push({
          label:          tc.label || '',
          input:          tc.input || '',
          expectedOutput: tc.expectedOutput || '',
          actualOutput:   actual,
          passed,
          isHidden:       tc.isHidden || false,
        });
      }
    }

    // Only real test cases (with an expected output to compare against)
    // count toward the score and gradebook.
    const totalCases = testCases.length;
    const score = totalCases > 0 ? Math.round((totalPassed / totalCases) * 100) : 0;

    const submission = await Submission.create({
      questionId,
      courseId:      courseId || question.courseId,
      studentId,
      studentUsername,
      rollNumber,
      language,
      code,
      testResults,
      score,
      totalPassed,
      totalCases,
      executionError,
    });

    // Update grade record (only when there are real test cases to grade against)
    if (totalCases > 0) {
      await updateGrade(studentId, courseId || question.courseId, questionId, question.title, score, rollNumber);
    }

    // Students get no details for hidden test cases (or for any case when the
    // whole question hides its tests). The full results stay saved for teachers.
    let out = submission;
    if (req.user.role === 'student') {
      out = typeof submission.toObject === 'function' ? submission.toObject() : { ...submission };
      out.testResults = (out.testResults || []).map(tr =>
        (tr.isHidden || question.hideTestCases)
          ? { ...tr, input: '', expectedOutput: '', actualOutput: '', isHidden: true }
          : tr);
    }
    res.json(out);
  } catch (err) {
    console.error('submitCode error:', err);
    res.status(500).json({ error: err.message });
  }
};

// GET /api/submissions/question/:questionId?studentId=xxx
// Teacher view: by default returns ONE row per student — their most recent
// submission for this question — sorted by roll number. Pass ?all=true to
// get the full submission history instead (most recent first).
exports.getSubmissions = async (req, res) => {
  try {
    const filter = { questionId: req.params.questionId };
    if (req.query.studentId) filter.studentId = req.query.studentId;
    const subs = await Submission.find(filter).sort({ submittedAt: -1 });

    if (req.query.all === 'true') {
      return res.json(subs);
    }

    // Collapse to the latest submission per student, with attempt counts.
    const latestByStudent = new Map();
    for (const sub of subs) {
      const key = sub.studentUsername || sub.studentId;
      const entry = latestByStudent.get(key);
      if (!entry) {
        latestByStudent.set(key, { ...sub.toObject(), attempts: 1 });
      } else {
        entry.attempts += 1;
      }
    }

    const result = Array.from(latestByStudent.values()).sort((a, b) => {
      const byRoll = compareRollNumbers(a.rollNumber, b.rollNumber);
      if (byRoll !== 0) return byRoll;
      // Students without a roll number sort after those with one
      if (!a.rollNumber && b.rollNumber) return 1;
      if (a.rollNumber && !b.rollNumber) return -1;
      return (a.studentId || '').localeCompare(b.studentId || '');
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/submissions/student/:studentId?courseId=xxx
exports.getStudentHistory = async (req, res) => {
  try {
    // Students may only view their own submission history; teachers can view anyone's.
    if (req.user.role === 'student' && req.user.name !== req.params.studentId) {
      return res.status(403).json({ error: 'You can only view your own submission history.' });
    }
    const filter = { studentId: req.params.studentId };
    if (req.query.courseId) filter.courseId = req.query.courseId;
    const subs = await Submission.find(filter)
      .populate('questionId', 'title difficulty language')
      .sort({ submittedAt: -1 });
    res.json(subs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/submissions/history?studentId=X&questionId=Y&courseId=Z  (teacher)
exports.getSubmissionHistory = async (req, res) => {
  try {
    const { studentId, questionId, courseId } = req.query;
    if (!studentId || !questionId) return res.status(400).json({ error: 'studentId and questionId required.' });
    const filter = { studentId, questionId };
    if (courseId) filter.courseId = courseId;
    const subs = await Submission.find(filter).sort({ submittedAt: -1 });
    res.json(subs);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/submissions/live/:sessionId — live submission counts for a session (teacher)
exports.getLiveCount = async (req, res) => {
  try {
    const session = await Session.findById(req.params.sessionId).lean();
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const questionIds = (session.questions || []).map(id => id.toString());
    const counts = await Promise.all(questionIds.map(async (qid) => {
      const total    = await Submission.countDocuments({ questionId: qid });
      const distinct = await Submission.distinct('studentUsername', { questionId: qid });
      return { questionId: qid, totalSubmissions: total, studentsAttempted: distinct.length };
    }));
    // `count` = total unique students who have submitted at least one answer in this session
    const count = new Set(counts.flatMap(c => [])).size ||
      (await Submission.distinct('studentUsername', { questionId: { $in: questionIds } })).length;
    res.json({ sessionId: session._id, isActive: session.isActive, count, counts });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/submissions/attempts?questionId=X&studentUsername=Y
exports.getAttemptCount = async (req, res) => {
  try {
    const { questionId, studentUsername } = req.query;
    if (!questionId || !studentUsername) return res.status(400).json({ error: 'questionId and studentUsername required.' });
    const count = await Submission.countDocuments({ questionId, studentUsername });
    res.json({ count });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// Helper — upsert grade after each submission (atomic to avoid race conditions)
async function updateGrade(studentId, courseId, questionId, questionTitle, score, rollNumber = '') {
  try {
    const qIdStr = questionId.toString();

    // Atomically increment attempts and update bestScore if improved
    const existing = await Grade.findOneAndUpdate(
      { studentId, courseId, 'grades.questionId': questionId },
      {
        $inc:  { 'grades.$.attempts': 1 },
        $max:  { 'grades.$.bestScore': score },
        $set:  { 'grades.$.lastSubmittedAt': new Date(), updatedAt: new Date() },
        ...(rollNumber ? { $setOnInsert: { rollNumber } } : {}),
      },
      { new: true }
    );

    if (!existing) {
      // First submission for this question — push a new grade entry
      await Grade.findOneAndUpdate(
        { studentId, courseId },
        {
          $push: { grades: { questionId, questionTitle, bestScore: score, attempts: 1, lastSubmittedAt: new Date() } },
          $setOnInsert: { rollNumber, totalScore: 0 },
          $set: { updatedAt: new Date() },
        },
        { upsert: true, new: true }
      );
    }

    // Recalculate totalScore as average of all bestScores
    const grade = await Grade.findOne({ studentId, courseId });
    if (grade && grade.grades.length > 0) {
      const avg = Math.round(grade.grades.reduce((s, g) => s + g.bestScore, 0) / grade.grades.length);
      await Grade.updateOne({ studentId, courseId }, { $set: { totalScore: avg } });
    }
  } catch (e) {
    console.error('updateGrade error:', e.message);
  }
}
