import { useSyncExternalStore } from 'react';
import { leadQualificationApi } from '../Services/leadQualificationApi.service';

const idle = { phase: 'idle', run: null, error: '' };
const executions = new Map();
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(key, execution) {
  executions.set(key, execution);
  listeners.forEach((listener) => listener());
}

export default function useBackgroundQualification(key) {
  const execution = useSyncExternalStore(subscribe, () => executions.get(key) ?? idle);

  async function start(input) {
    const previous = executions.get(key) ?? idle;
    if (previous.phase === 'running' || previous.phase === 'finishing') return;

    publish(key, { ...previous, phase: 'running', error: '' });
    try {
      const run = await leadQualificationApi.run(input);
      publish(key, { phase: 'finishing', run, error: '' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      publish(key, { phase: 'completed', run, error: '' });
      return run;
    } catch (error) {
      publish(key, { ...previous, phase: 'failed', error: error.message || 'Lead qualification failed.' });
    }
  }

  function forgetRun(id) {
    const current = executions.get(key);
    if (current?.run?.id === id) publish(key, { ...current, run: null });
  }

  return { execution, qualifying: execution.phase === 'running' || execution.phase === 'finishing', start, forgetRun };
}
