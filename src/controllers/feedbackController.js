import { findUserByRawId } from '../models/usersModel.js';
import { createFeedback, ensureFeedbackSchema } from '../models/feedbackModel.js';
import { logger } from '../utils/logger.js';

export const submitFeedback = async (req, res) => {
    try {
        const { rawId, rating, subject, feedback } = req.body;

        if (!rawId || !rating || !subject || !feedback) {
            return res.status(400).json({ message: 'All fields are required' });
        }

        if (rating < 1 || rating > 5) {
            return res.status(400).json({ message: 'rating must be between 1 and 5' });
        }

        const user = await findUserByRawId(rawId);
        if (!user) {
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        await ensureFeedbackSchema();
        await createFeedback(rawId, rating, subject, feedback);

        res.status(200).json({ message: 'Feedback submitted successfully' });
    } catch (error) {
        logger.error(`Error submitting feedback: ${error.message}`);
        res.status(500).json({ message: error.message });
    }
};
