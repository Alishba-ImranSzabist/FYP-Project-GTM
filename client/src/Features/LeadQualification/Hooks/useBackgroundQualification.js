import { useEffect, useSyncExternalStore } from 'react';
import { leadQualificationApi } from '../Services/leadQualificationApi.service';
import { draftCreationId } from '../../../utils/wizardDraftRecovery';

const idle = { phase: 'idle', run: null, error: '' };
const executions = new Map();
const listeners = new Set();
const activeRequests = new Set();
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function readExecution(key) {
  if (executions.has(key)) return executions.get(key);
  try {
    const requestId = localStorage.getItem(`${key}:pending-request`);
    if (/^[a-f\d]{24}$/.test(requestId || '')) {
      const execution = { ...idle, phase: 'running', requestId };
      executions.set(key, execution);
      return execution;
    }
  } catch { /* The current tab still tracks an active run. */ }
  return idle;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(key, execution) {
  executions.set(key, execution);
  listeners.forEach((listener) => listener());
}

function clearPending(key, requestId) {
  try {
    const pendingKey = `${key}:pending-request`;
    if (localStorage.getItem(pendingKey) === requestId) localStorage.removeItem(pendingKey);
  } catch { /* The current tab still tracks the completed run. */ }
}

function fail(key, requestId, error) {
  clearPending(key, requestId);
  publish(key, { phase: 'failed', run: null, error });
}

async function complete(key, requestId, run) {
  if (run.status === 'failed') {
    fail(key, requestId, run.errorMessage || 'Lead qualification failed.');
    return;
  }
  publish(key, { phase: 'finishing', run, error: '' });
  await pause(500);
  clearPending(key, requestId);
  publish(key, { phase: 'completed', run, error: '' });
  return run;
}

async function waitForResult(key, requestId, startError) {
  let missing = 0;
  while (true) {
    try {
      const run = await leadQualificationApi.requestStatus(requestId);
      if (run.status !== 'running') return complete(key, requestId, run);
      missing = 0;
    } catch (error) {
      if (error.status === 404 && ++missing >= 4) {
        fail(key, requestId, startError || 'The server could not confirm the qualification. Your selection is saved.');
        return;
      }
      if (error.status >= 400 && error.status < 500 && error.status !== 404 && error.status !== 429) {
        fail(key, requestId, error.message);
        return;
      }
    }
    await pause(2500);
  }
}

export default function useBackgroundQualification(key) {
  const execution = useSyncExternalStore(subscribe, () => readExecution(key));

  useEffect(() => {
    const { requestId, phase } = readExecution(key);
    if (phase !== 'running' || !requestId || activeRequests.has(key)) return;
    activeRequests.add(key);
    waitForResult(key, requestId).finally(() => activeRequests.delete(key));
  }, [key]);

  async function start(input) {
    if (activeRequests.has(key) || readExecution(key).phase === 'running') return;
    const requestId = draftCreationId();
    activeRequests.add(key);
    try { localStorage.setItem(`${key}:pending-request`, requestId); } catch { /* Continue in this tab. */ }
    publish(key, { phase: 'running', requestId, run: null, error: '' });
    try {
      const run = await leadQualificationApi.run({ ...input, requestId });
      return await (run.status === 'running' ? waitForResult(key, requestId) : complete(key, requestId, run));
    } catch (error) {
      if (error.status === 0 || error.status >= 500) return await waitForResult(key, requestId, error.message);
      fail(key, requestId, error.message || 'Lead qualification failed.');
    } finally {
      activeRequests.delete(key);
    }
  }

  function forgetRun(id) {
    const current = executions.get(key);
    if (current?.run?.id === id) publish(key, { ...current, run: null });
  }

  return { execution, qualifying: execution.phase === 'running' || execution.phase === 'finishing', start, forgetRun };
}
