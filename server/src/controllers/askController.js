const { askMatch } = require("../services/askMatchService");

const postAskMatch = async (req, res, next) => {
  try {
    const { id: matchId } = req.params;
    const { question } = req.body || {};

    if (question === undefined) {
      return res.status(400).json({ message: "question is required" });
    }

    const result = await askMatch(matchId, question);
    return res.status(200).json({ answer: result.answer });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return next(error);
  }
};

module.exports = { postAskMatch };
