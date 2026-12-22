/**
 * addDemoSession.js — creates a ready-to-demo session with one question per
 * language (+ one multi-language question), as demo_teacher.
 *
 * Run from the backend folder (backend must be running):
 *   node addDemoSession.js            -> uses the CS201 demo course (or your first course)
 *   node addDemoSession.js ABC123     -> uses the course with that code
 */
const axios = require('axios');
const BASE = process.env.API_URL || 'http://localhost:5001/api';

const SUM_DESC = 'Read two integers from standard input and print their **sum**.\n\nExample: input `3 4` → output `7`';
const SUM_TESTS = [
  { label: 'Small numbers', input: '3 4',     expectedOutput: '7',  isHidden: false },
  { label: 'Zero',          input: '0 0',     expectedOutput: '0',  isHidden: false },
  { label: 'Negative',      input: '-5 12',   expectedOutput: '7',  isHidden: true  },
  { label: 'Large',         input: '100000 250000', expectedOutput: '350000', isHidden: true },
];

const QUESTIONS = [
  { title: 'C – Sum of Two Numbers', language: 'c', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: '#include <stdio.h>\nint main() {\n    int a, b;\n    scanf("%d %d", &a, &b);',
    placeholderCode: '    // print a + b',
    driverPostCode: '    return 0;\n}',
    answer: '    printf("%d\\n", a + b);', testCases: SUM_TESTS },

  { title: 'C++ – Sum of Two Numbers', language: 'cpp', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: '#include <iostream>\nusing namespace std;\nint main() {\n    int a, b;\n    cin >> a >> b;',
    placeholderCode: '    // print a + b',
    driverPostCode: '    return 0;\n}',
    answer: '    cout << a + b << endl;', testCases: SUM_TESTS },

  { title: 'Python – Sum of Two Numbers', language: 'python', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: 'a, b = map(int, input().split())',
    placeholderCode: '# print a + b',
    driverPostCode: '',
    answer: 'print(a + b)', testCases: SUM_TESTS },

  { title: 'JavaScript – Sum of Two Numbers', language: 'javascript', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: "const [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);",
    placeholderCode: '// print a + b',
    driverPostCode: '',
    answer: 'console.log(a + b);', testCases: SUM_TESTS },

  { title: 'Java – Sum of Two Numbers', language: 'java', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: 'import java.util.Scanner;\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        int a = sc.nextInt(), b = sc.nextInt();',
    placeholderCode: '        // print a + b',
    driverPostCode: '    }\n}',
    answer: '        System.out.println(a + b);', testCases: SUM_TESTS },

  { title: 'C# – Sum of Two Numbers', language: 'csharp', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: 'using System;\nclass Program {\n    static void Main() {\n        var p = Console.ReadLine().Split(\' \');\n        int a = int.Parse(p[0]), b = int.Parse(p[1]);',
    placeholderCode: '        // print a + b',
    driverPostCode: '    }\n}',
    answer: '        Console.WriteLine(a + b);', testCases: SUM_TESTS },

  { title: 'Ruby – Sum of Two Numbers', language: 'ruby', difficulty: 'easy', description: SUM_DESC,
    driverPreCode: 'a, b = gets.split.map(&:to_i)',
    placeholderCode: '# print a + b',
    driverPostCode: '',
    answer: 'puts a + b', testCases: SUM_TESTS },

  { title: 'MIPS – Sum of Two Numbers', language: 'mips', difficulty: 'medium',
    description: 'Read two integers (one per line) with `syscall`, then print their **sum** and exit.',
    driverPreCode: '', driverPostCode: '',
    placeholderCode: '.text\nmain:\n    # read two integers, print their sum, exit\n',
    answer: '.text\nmain:\n    li $v0, 5\n    syscall\n    move $t0, $v0\n    li $v0, 5\n    syscall\n    add $a0, $t0, $v0\n    li $v0, 1\n    syscall\n    li $v0, 10\n    syscall',
    testCases: [
      { label: 'Small numbers', input: '3\n4',   expectedOutput: '7',  isHidden: false },
      { label: 'Negative',      input: '-5\n12', expectedOutput: '7',  isHidden: true  },
    ] },

  { title: 'Flex – Count Digits', language: 'flex', difficulty: 'medium',
    description: 'Write a Flex lexer that prints the **number of digit characters** (0–9) in the input.\n\nExample: `abc 123 x9` → `4`',
    driverPreCode: '', driverPostCode: '',
    placeholderCode: '%option noyywrap\n%{\n    int count = 0;\n%}\n%%\n/* add your rules here */\n.|\\n { }\n%%\nint main() {\n    yylex();\n    printf("%d\\n", count);\n    return 0;\n}',
    answer: '%option noyywrap\n%{\n    int count = 0;\n%}\n%%\n[0-9]  { count++; }\n.|\\n   { }\n%%\nint main() {\n    yylex();\n    printf("%d\\n", count);\n    return 0;\n}',
    testCases: [
      { label: 'Mixed',      input: 'abc 123 x9',  expectedOutput: '4', isHidden: false },
      { label: 'No digits',  input: 'hello world', expectedOutput: '0', isHidden: true  },
    ] },

  { title: 'SQL – High-Scoring Students', language: 'sql', difficulty: 'easy',
    description: 'The `students` table has columns `id`, `name`, `grade`.\n\nReturn the **name** of every student with a grade **above 80**, sorted by grade **descending**.',
    driverPreCode: '', driverPostCode: '',
    placeholderCode: '-- Write your SQL query here\n',
    answer: 'SELECT name FROM students WHERE grade > 80 ORDER BY grade DESC;',
    testCases: [
      { label: 'Standard data',
        input: "CREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT, grade INTEGER);\nINSERT INTO students VALUES (1,'Alice',92),(2,'Bob',75),(3,'Carol',88),(4,'Eve',95);",
        expectedOutput: 'Eve\nAlice\nCarol', isHidden: false },
      { label: 'Nobody above 80',
        input: "CREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT, grade INTEGER);\nINSERT INTO students VALUES (1,'Bob',75),(2,'Dan',60);",
        expectedOutput: '', isHidden: true },
    ] },
];

// One question that can be solved in several languages (new feature)
const MULTI = {
  base: { title: 'Multi-language – Sum of Two Numbers', language: 'python', difficulty: 'easy',
    description: SUM_DESC + '\n\n**Solve it in any language you like** — pick one from the dropdown.',
    driverPreCode: 'a, b = map(int, input().split())', placeholderCode: '# print a + b', driverPostCode: '',
    answer: 'print(a + b)', testCases: SUM_TESTS },
  variants: [
    { language: 'c', driverPreCode: '#include <stdio.h>\nint main() {\n    int a, b;\n    scanf("%d %d", &a, &b);',
      placeholderCode: '    // print a + b', driverPostCode: '    return 0;\n}' },
    { language: 'cpp', driverPreCode: '#include <iostream>\nusing namespace std;\nint main() {\n    int a, b;\n    cin >> a >> b;',
      placeholderCode: '    // print a + b', driverPostCode: '    return 0;\n}' },
    { language: 'javascript', driverPreCode: "const [a, b] = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);",
      placeholderCode: '// print a + b', driverPostCode: '' },
  ],
};

async function main() {
  const { data: { token } } = await axios.post(`${BASE}/auth/login`, { username: 'demo_teacher', password: 'teacher123' });
  const api = axios.create({ headers: { Authorization: `Bearer ${token}` } });

  const courses = (await api.get(`${BASE}/courses/mine`)).data;
  if (!courses.length) { console.error('No courses found for demo_teacher — run seedDemo.js first.'); process.exit(1); }
  console.log('Courses:', courses.map(c => `${c.code} (${c.name})`).join(', '));

  const wanted = (process.argv[2] || '').toUpperCase();
  const course = (wanted && courses.find(c => c.code === wanted))
              || courses.find(c => /CS201/i.test(c.name))
              || courses[0];
  console.log(`Using course ${course.code} — ${course.name}`);

  const stamp = new Date().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  const session = (await api.post(`${BASE}/sessions`, {
    name: `Demo – All Languages (${stamp})`,
    description: 'One question per language, plus a question you can solve in several languages.',
    courseId: course.code, isTimed: false,
  })).data;

  for (const q of QUESTIONS) {
    await api.post(`${BASE}/sessions/${session._id}/questions`, { ...q, hideTestCases: false, isAnswerVisible: false });
    console.log(`  ✓ ${q.title}`);
  }

  // Multi-language question: create, then attach the extra languages
  const created = (await api.post(`${BASE}/sessions/${session._id}/questions`, { ...MULTI.base, hideTestCases: false, isAnswerVisible: false })).data.question;
  await api.put(`${BASE}/questions/${created._id}`, { variants: MULTI.variants });
  console.log(`  ✓ ${MULTI.base.title}  (python + c, cpp, javascript)`);

  // Make it visible to students
  await api.put(`${BASE}/sessions/${session._id}`, { isActive: true });

  console.log(`\nDone. "${session.name}" is live in ${course.code} with ${QUESTIONS.length + 1} questions.`);
  console.log('Students: log in as student_alice / student123 → open the course → Sessions.');
}

main().catch(e => {
  if (e.code === 'ECONNREFUSED') console.error('Backend is not running on port 5001 — run: pm2 status');
  else console.error(e.response?.data || e.message);
  process.exit(1);
});
