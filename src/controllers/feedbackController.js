import { findUserByRawId } from '../models/usersModel.js';
import { createFeedback } from '../models/feedbackModel.js';
import { badRequest, sendError } from '../utils/errors.js';
import { isValidRawId, isBoundedText } from '../utils/validators.js';

const MAX_SUBJECT_LENGTH = 255;   // feedback.subject is VARCHAR(255)
const MAX_FEEDBACK_LENGTH = 5000;

export const submitFeedback = async (req, res) => {
    try {
        const { rawId, rating, subject, feedback } = req.body ?? {};

        if (!rawId || !rating || !subject || !feedback) {
            throw badRequest('All fields are required');
        }

        // Accept 4 or "4", reject 4.5, "abc", [4] ...
        const numericRating = typeof rating === 'string' && /^\d$/.test(rating) ? Number(rating) : rating;
        if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
            throw badRequest('rating must be between 1 and 5');
        }

        if (!isValidRawId(rawId)) throw badRequest('Invalid credentials');
        if (!isBoundedText(subject, MAX_SUBJECT_LENGTH)) {
            throw badRequest(`subject must be text of at most ${MAX_SUBJECT_LENGTH} characters`);
        }
        if (!isBoundedText(feedback, MAX_FEEDBACK_LENGTH)) {
            throw badRequest(`feedback must be text of at most ${MAX_FEEDBACK_LENGTH} characters`);
        }

        const user = await findUserByRawId(rawId);
        if (!user) throw badRequest('Invalid credentials');

        await createFeedback(rawId, numericRating, subject.trim(), feedback.trim());

        res.status(200).json({ message: 'Feedback submitted successfully' });
    } catch (error) {
        sendError(res, error, 'submitFeedback');
    }
};
