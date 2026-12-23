import { ApiError } from './ApiError.js';

// A browser may reload after a POST reached MongoDB but before its response arrived.
// Using the same creation ID makes the retry return the owned document instead of a duplicate.
export async function createWizardRecord(Model, userId, data, creationId) {
  try {
    const record = await Model.create({ ...data, userId, ...(creationId && { _id: creationId }) });
    return { record, reused: false };
  } catch (error) {
    if (!creationId || error.code !== 11000) throw error;
    const record = await Model.findOne({ _id: creationId, userId });
    if (!record) throw ApiError.conflict('This creation request could not be recovered. Please reopen the form.');
    return { record, reused: true };
  }
}
