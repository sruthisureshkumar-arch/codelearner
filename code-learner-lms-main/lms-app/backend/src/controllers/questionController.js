const Question = require('../models/Question');

// Extra ("also allow solving in…") languages.
// - Flex/Lex and SQL can never be an extra language: their questions are
//   specific to that language (lexer rules / table setup).
// - A question whose main language is Flex or SQL gets no extra languages.
const NO_EXTRA_LANGS = ['flex', 'lexyacc', 'sql'];
function cleanVariants(primaryLang, variants) {
  if (!Array.isArray(variants) || NO_EXTRA_LANGS.includes(primaryLang)) return [];
  const seen = new Set([primaryLang]);
  return variants.filter(v => {
    if (!v || !v.language || seen.has(v.language) || NO_EXTRA_LANGS.includes(v.language)) return false;
    seen.add(v.language);
    return true;
  });
}

exports.getQuestions = async (req, res) => {
  try {
    const questions = await Question.find({ courseId: req.params.courseId }).sort({ createdAt: -1 });
    res.json(questions);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

// GET /api/questions/pool/:courseId — all pool questions for a course
exports.getPoolQuestions = async (req, res) => {
  try {
    const questions = await Question.find({ courseId: req.params.courseId, inPool: true }).sort({ createdAt: -1 });
    res.json(questions);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

// POST /api/questions/pool — create a standalone pool question
exports.createPoolQuestion = async (req, res) => {
  try {
    const { title, description, courseId, difficulty, language, placeholderCode, driverPreCode, driverPostCode, testCases, hideTestCases, maxAttempts, topic } = req.body;
    if (!title || !description || !courseId) return res.status(400).json({ error: 'title, description and courseId are required.' });
    const q = await Question.create({
      title, description, courseId,
      createdBy: req.user.username,
      difficulty: difficulty || 'medium',
      language: language || 'c',
      placeholderCode: placeholderCode || '',
      driverPreCode: driverPreCode || '',
      driverPostCode: driverPostCode || '',
      testCases: testCases || [],
      hideTestCases: !!hideTestCases,
      maxAttempts: maxAttempts || 0,
      topic: topic || '',
      inPool: true,
    });
    res.status(201).json(q);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.getQuestion = async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);
    if (!question) return res.status(404).json({ error: 'Not found' });
    res.json(question);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.createQuestion = async (req, res) => {
  try {
    const { title, description, courseId, createdBy, difficulty, placeholderCode, language, testCases } = req.body;
    if (!title || !description || !courseId || !createdBy)
      return res.status(400).json({ error: 'Missing required fields' });
    const question = new Question({ title, description, courseId, createdBy, difficulty, placeholderCode: placeholderCode || '', language: language || 'mips', testCases: testCases || [] });
    res.status(201).json(await question.save());
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.updateQuestion = async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);
    if (!question) return res.status(404).json({ error: 'Not found' });
    const fields = ['title', 'description', 'answer', 'isAnswerVisible', 'difficulty', 'placeholderCode', 'driverPreCode', 'driverPostCode', 'language', 'testCases', 'hideTestCases', 'maxAttempts', 'topic', 'inPool', 'variants'];
    fields.forEach(f => { if (req.body[f] !== undefined) question[f] = req.body[f]; });
    // Clean up variants: unique, not the primary language, no Flex/SQL extras
    question.variants = cleanVariants(question.language, question.variants);
    res.json(await question.save());
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.updateAnswerVisibility = async (req, res) => {
  try {
    const { isAnswerVisible } = req.body;
    if (typeof isAnswerVisible !== 'boolean') return res.status(400).json({ error: 'isAnswerVisible must be boolean' });
    const question = await Question.findByIdAndUpdate(req.params.id, { isAnswerVisible }, { new: true });
    if (!question) return res.status(404).json({ error: 'Not found' });
    res.json(question);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.submitAnswer = async (req, res) => {
  try {
    const { answer } = req.body;
    if (!answer?.trim()) return res.status(400).json({ error: 'Answer cannot be empty' });
    const question = await Question.findByIdAndUpdate(req.params.id, { answer }, { new: true });
    if (!question) return res.status(404).json({ error: 'Not found' });
    res.json(question);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

exports.deleteQuestion = async (req, res) => {
  try {
    const question = await Question.findByIdAndDelete(req.params.id);
    if (!question) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch (e) { res.status(500).json({ error: e.message }); }
};

// POST /api/questions/:id/duplicate — clone a question
exports.duplicateQuestion = async (req, res) => {
  try {
    const src = await Question.findById(req.params.id);
    if (!src) return res.status(404).json({ error: 'Not found' });
    const obj = src.toObject();
    delete obj._id; delete obj.createdAt; delete obj.updatedAt;
    obj.title = `${obj.title} (copy)`;
    // give each test case a fresh _id
    obj.testCases = (obj.testCases || []).map(tc => ({ ...tc, _id: undefined }));
    const copy = await Question.create(obj);
    res.status(201).json(copy);
  } catch (e) { res.status(500).json({ error: e.message }); }
};

// POST /api/questions/import — bulk import questions into a session
// Body: { sessionId, courseId, questions: [{ title, description, difficulty, language, placeholderCode, driverPreCode, driverPostCode, testCases, topic }] }
exports.importQuestions = async (req, res) => {
  try {
    const { sessionId, courseId, questions: incoming } = req.body;
    if (!Array.isArray(incoming) || !incoming.length) {
      return res.status(400).json({ error: 'questions array is required.' });
    }
    if (!courseId) return res.status(400).json({ error: 'courseId is required.' });
    if (incoming.length > 200) return res.status(400).json({ error: 'At most 200 questions can be imported at once.' });
    const Session = require('../models/Session');
    const str = (v) => (typeof v === 'string' ? v : '');
    const created = [];
    for (const q of incoming) {
      if (!q || !str(q.title).trim()) return res.status(400).json({ error: 'Every question needs a title.' });
      const language = str(q.language) || 'c';
      const isSql = language === 'sql' || language === 'lexyacc';   // no driver code for these
      // Model answers are never imported (exports don't contain them) — add them in the Answer tab.
      const doc = await Question.create({
        title:          str(q.title).trim(),
        description:    str(q.description) || '(no description)',
        courseId:       courseId,
        createdBy:      req.user.username,
        difficulty:     ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
        language,
        placeholderCode: str(q.placeholderCode),
        driverPreCode:  isSql ? '' : str(q.driverPreCode),
        driverPostCode: isSql ? '' : str(q.driverPostCode),
        variants:       cleanVariants(language, (q.variants || []).map(v => v && ({
          language: str(v.language), placeholderCode: str(v.placeholderCode),
          driverPreCode: str(v.driverPreCode), driverPostCode: str(v.driverPostCode),
        }))),
        testCases:      (Array.isArray(q.testCases) ? q.testCases : []).map(tc => ({
          label: str(tc && tc.label), input: str(tc && tc.input), appendSql: str(tc && tc.appendSql),
          expectedOutput: str(tc && tc.expectedOutput), isHidden: !!(tc && tc.isHidden),
        })),
        hideTestCases:  !!q.hideTestCases,
        maxAttempts:    Math.max(0, parseInt(q.maxAttempts, 10) || 0),
        topic:          str(q.topic),
        inPool:         !!q.inPool,
      });
      created.push(doc);
    }
    // If a sessionId was provided, link questions to the session
    if (sessionId) {
      await Session.findByIdAndUpdate(sessionId, {
        $addToSet: { questions: { $each: created.map(d => d._id) } },
      });
    }
    res.status(201).json({ imported: created.length, questions: created });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
