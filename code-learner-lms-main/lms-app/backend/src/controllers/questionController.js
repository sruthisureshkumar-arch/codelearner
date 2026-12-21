const Question = require('../models/Question');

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
    // Clean up variants: unique languages, never the same as the primary language
    if (Array.isArray(question.variants)) {
      const seen = new Set([question.language]);
      question.variants = question.variants.filter(v => {
        if (!v || !v.language || seen.has(v.language)) return false;
        seen.add(v.language);
        return true;
      });
    }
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
    const Session = require('../models/Session');
    const created = [];
    for (const q of incoming) {
      const doc = await Question.create({
        title:          q.title       || 'Untitled',
        description:    q.description || '',
        courseId:       courseId,
        createdBy:      req.user.username,
        difficulty:     q.difficulty  || 'medium',
        language:       q.language    || 'c',
        placeholderCode: q.placeholderCode || '',
        driverPreCode:  q.driverPreCode  || '',
        driverPostCode: q.driverPostCode || '',
        testCases:      q.testCases      || [],
        hideTestCases:  !!q.hideTestCases,
        maxAttempts:    q.maxAttempts    || 0,
        topic:          q.topic          || '',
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
