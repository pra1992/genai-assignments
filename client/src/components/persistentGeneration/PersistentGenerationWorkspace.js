import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, Divider, FormControlLabel,
  MenuItem, Stack, TextField, Typography
} from '@mui/material';
import { MockError, persistentGenerationMock as api } from '../../services/persistentGenerationMock';
import {
  PersistentApiError, persistentGenerationApi, readPendingOperation, savePendingOperation, clearPendingOperation
} from '../../services/persistentGenerationApi';
import CaseReview from './CaseReview';

const demoStates = [
  ['normal', 'Normal'], ['fallback', 'Provider fallback'], ['no-context', 'No matching context'],
  ['rate-limit', 'Rate limited'], ['conflict', 'Review conflict'], ['expired', 'Unavailable conversation'],
  ['failed', 'Service failure']
];

function message(error) {
  return error instanceof MockError || error instanceof PersistentApiError ? error :
    new PersistentApiError({ code: 'INTERNAL_ERROR', message: 'The operation failed. Check its status before retrying.' });
}

function CaseDetails({ item }) {
  return <Box sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
    <Typography variant="subtitle1">{item.testCaseId}: {item.testCaseTitle}</Typography>
    <Typography variant="body2">Case ID: {item.caseRecordId}</Typography>
    <Typography variant="body2">{item.module} · {item.priority} · {item.testType}</Typography>
    <Typography variant="body2">Description: {item.testCaseDescription}</Typography>
    <Typography variant="body2">Preconditions: {item.preconditions}</Typography>
    <Typography variant="body2">Steps:{'\n'}{item.testSteps}</Typography>
    <Typography variant="body2">Expected: {item.expectedResults}</Typography>
  </Box>;
}

export default function PersistentGenerationWorkspace({ mode: workspaceMode = 'mock', initialLaunch, onUnsavedChangesChange = () => {} }) {
  const isMock = workspaceMode === 'mock';
  const service = isMock ? api : persistentGenerationApi;
  const [conversations, setConversations] = useState([]);
  const [conversationCursor, setConversationCursor] = useState(null);
  const [conversation, setConversation] = useState(null);
  const [executions, setExecutions] = useState([]);
  const [executionCursor, setExecutionCursor] = useState(null);
  const [execution, setExecution] = useState(null);
  const [parent, setParent] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [reviewsCursor, setReviewsCursor] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesCursor, setMessagesCursor] = useState(null);
  const [selectedFeedback, setSelectedFeedback] = useState([]);
  const [sourceType, setSourceType] = useState(initialLaunch?.sourceType || 'text');
  const [query, setQuery] = useState(initialLaunch?.query || '');
  const [storyKey, setStoryKey] = useState(initialLaunch?.storyKey || '');
  const [mode, setMode] = useState('rag');
  const [countMode, setCountMode] = useState('auto');
  const [count, setCount] = useState('3');
  const [scenario, setScenario] = useState('normal');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [validation, setValidation] = useState('');
  const [reviewState, setReviewState] = useState(null);
  const [reviewError, setReviewError] = useState(null);
  const [pending, setPending] = useState(null);
  const [polling, setPolling] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [recoveryBlocked, setRecoveryBlocked] = useState(false);

  const refreshConversations = useCallback(async (cursor = null) => {
    const result = await service.listConversations(cursor);
    setConversations(previous => cursor ? [...previous, ...result.conversations] : result.conversations);
    setConversationCursor(result.nextCursor);
  }, [service]);

  useEffect(() => {
    let active = true;
    if (!isMock) {
      try {
        const saved = readPendingOperation();
        setPending(saved);
        if (saved?.kind === 'generation' && saved.executionId) setPolling(true);
      } catch (failure) { setRecoveryBlocked(true); setError(message(failure)); }
    }
    service.listConversations().then(result => {
      if (active) {
        setConversations(result.conversations);
        setConversationCursor(result.nextCursor);
        setLoadingConversations(false);
      }
    }).catch(failure => { if (active) { setError(message(failure)); setLoadingConversations(false); } });
    return () => { active = false; };
  }, [service, isMock]);

  const loadExecutions = async (conversationId, cursor = null) => {
    const result = await service.listExecutions(conversationId, cursor);
    setExecutions(previous => cursor ? [...previous, ...result.executions] : result.executions);
    setExecutionCursor(result.nextCursor);
  };

  const refreshMemory = async conversationId => {
    const result = await service.getConversation(conversationId);
    setMessages(result.messages);
    setMessagesCursor(result.nextCursor);
  };

  const loadExecution = async (conversationId, executionId) => {
    const result = await service.getExecution(conversationId, executionId);
    const parentResult = result.execution.revision
      ? await service.getExecution(conversationId, result.execution.revision.parentExecutionId) : null;
    setExecution(result.execution);
    setParent(parentResult?.execution || null);
    setReviews(result.reviews);
    setReviewsCursor(result.reviewsNextCursor);
    setSelectedFeedback([]);
    return result.execution;
  };

  const startPending = operation => {
    if (readPendingOperation()) {
      throw new PersistentApiError({ code: 'PENDING_OPERATION', message: 'Resolve or retry the pending request before starting another operation.' });
    }
    savePendingOperation(operation);
    setPending(operation);
  };

  const updatePending = operation => {
    if (readPendingOperation()?.key !== operation.key) return false;
    savePendingOperation(operation);
    setPending(current => current?.key === operation.key ? operation : current);
    return true;
  };

  const finishPending = operation => {
    if (readPendingOperation()?.key !== operation.key) return;
    clearPendingOperation();
    setPending(current => current?.key === operation.key ? null : current);
    setPolling(false);
  };

  const submitOperation = async operation => {
    if (isMock) {
      return operation.kind === 'generation'
        ? service.generate(operation.conversationId, operation.body, scenario)
        : service.review(operation.conversationId, operation.executionId, operation.caseRecordId, operation.body, scenario);
    }
    let active = operation;
    if (pending) {
      if (pending.kind !== operation.kind || pending.conversationId !== operation.conversationId ||
          (pending.kind === 'review' && pending.executionId !== operation.executionId) ||
          pending.caseRecordId !== operation.caseRecordId ||
          JSON.stringify(pending.body) !== JSON.stringify(operation.body)) {
        throw new PersistentApiError({ code: 'PENDING_OPERATION', message: 'Resolve or retry the pending request before starting another operation.' });
      }
      active = pending;
    } else {
      active = { ...operation, key: crypto.randomUUID() };
      startPending(active);
    }
    try {
      const result = active.kind === 'generation'
        ? await service.generate(active.conversationId, active.body, active.key)
        : await service.review(active.conversationId, active.executionId, active.caseRecordId, active.body, active.key);
      if (active.kind === 'generation' && result.execution.status === 'pending') {
        if (updatePending({ ...active, executionId: result.execution.executionId })) setPolling(true);
      } else {
        finishPending(active);
      }
      return result;
    } catch (failure) {
      const error = message(failure);
      if (error.executionId && active.kind === 'generation') {
        if (updatePending({ ...active, executionId: error.executionId })) setPolling(true);
      } else if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) {
        finishPending(active);
      }
      throw error;
    }
  };

  useEffect(() => {
    if (isMock || !polling || pending?.kind !== 'generation' || !pending.executionId) return undefined;
    let stopped = false;
    let timer;
    let attempts = 0;
    const controller = new AbortController();
    const check = async () => {
      try {
        const result = await service.getExecution(pending.conversationId, pending.executionId, null, controller.signal);
        if (stopped) return;
        attempts++;
        setExecution(current => current?.executionId === result.execution.executionId ? result.execution : current);
        if (result.execution.status !== 'pending') {
          if (conversation?.conversationId === pending.conversationId) {
            try {
              const [history, list] = await Promise.all([
                service.getConversation(pending.conversationId), service.listExecutions(pending.conversationId)
              ]);
              if (stopped) return;
              setMessages(history.messages);
              setMessagesCursor(history.nextCursor);
              setExecutions(list.executions);
              setExecutionCursor(list.nextCursor);
            } catch (failure) {
              if (stopped) return;
              setError(message(failure));
            }
          }
          if (readPendingOperation()?.key === pending.key) {
            clearPendingOperation();
            setPending(current => current?.key === pending.key ? null : current);
            setPolling(false);
          }
          return;
        }
        if (attempts >= 20) {
          setPolling(false);
          setError(new PersistentApiError({ code: 'POLLING_STOPPED', message: 'Status checking stopped. Check or retry the same request when ready.' }));
          return;
        }
        timer = setTimeout(check, 3000);
      } catch (failure) {
        if (!stopped) {
          setError(message(failure));
          setPolling(false);
        }
      }
    };
    timer = setTimeout(check, 3000);
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [isMock, polling, pending, service, conversation]);

  const run = async (label, operation) => {
    setBusy(label);
    setError(null);
    try { await operation(); } catch (failure) { setError(message(failure)); } finally { setBusy(''); }
  };

  const retryPending = () => run('Retrying the saved request', async () => {
    const operation = pending;
    const result = await submitOperation(operation);
    const history = await service.getConversation(operation.conversationId);
    setConversation(history.conversation);
    setSourceType(history.conversation.sourceType);
    setMessages(history.messages);
    setMessagesCursor(history.nextCursor);
    await loadExecutions(operation.conversationId);
    const executionId = operation.kind === 'generation' ? result.execution.executionId : operation.executionId;
    await loadExecution(operation.conversationId, executionId);
    setReviewState(null);
  });

  const createConversation = () => run('Creating conversation', async () => {
    let created;
    try {
      ({ conversation: created } = await service.createConversation({ sourceType }));
    } catch (failure) {
      const error = message(failure);
      if (!isMock && (!error.status || error.status >= 500)) {
        throw new PersistentApiError({ code: 'CREATE_UNCERTAIN', message: 'Conversation creation could not be confirmed. Refresh the history before trying again.', correlationId: error.correlationId });
      }
      throw error;
    }
    await refreshConversations();
    setConversation(created);
    setExecutions([]);
    setExecution(null);
    setParent(null);
    setReviews([]);
    setReviewsCursor(null);
    setSelectedFeedback([]);
    setMessages([]);
    setMessagesCursor(null);
    if (conversation) { setQuery(''); setStoryKey(''); }
    setValidation('');
  });

  const selectConversation = selected => run('Loading conversation', async () => {
    const history = await service.getConversation(selected.conversationId);
    await loadExecutions(selected.conversationId);
    setConversation(history.conversation);
    setMessages(history.messages);
    setMessagesCursor(history.nextCursor);
    setSourceType(selected.sourceType);
    setExecution(null);
    setParent(null);
    setReviews([]);
    setReviewsCursor(null);
    setSelectedFeedback([]);
    setQuery('');
    setStoryKey('');
    setValidation('');
  });

  const generate = () => {
    if (!conversation) return setValidation('Start or select a mock conversation first.');
    if (sourceType === 'text' && (!query.trim() || query.length > 30000)) return setValidation('Enter a story of at most 30,000 characters.');
    if (sourceType === 'jira' && !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(storyKey.trim())) return setValidation('Enter a valid ingested Jira key, such as DEMO-1.');
    if (countMode === 'custom' && (!/^\d+$/.test(count) || Number(count) < 1 || Number(count) > 50)) return setValidation('Custom count must be a whole number from 1 to 50.');
    setValidation('');
    const request = { sourceType, mode, countMode, ...(sourceType === 'text' ? { query: query.trim() } : { storyKey: storyKey.trim().toUpperCase() }),
      ...(countMode === 'custom' ? { count: Number(count) } : {}) };
    run(isMock ? 'Generating mock cases' : 'Generating cases', async () => {
      const result = await submitOperation({ kind: 'generation', conversationId: conversation.conversationId, body: request });
      await loadExecutions(conversation.conversationId);
      await loadExecution(conversation.conversationId, result.execution.executionId);
      if (!isMock && result.execution.status === 'completed') await refreshMemory(conversation.conversationId);
    });
  };

  const saveReview = async payload => {
    setBusy(isMock ? 'Saving mock review' : 'Saving review');
    setReviewError(null);
    try {
      await submitOperation({ kind: 'review', conversationId: conversation.conversationId,
        executionId: execution.executionId, caseRecordId: reviewState.currentCase.caseRecordId, body: payload });
      await loadExecution(conversation.conversationId, execution.executionId);
      await loadExecutions(conversation.conversationId);
      setReviewState(null);
    } catch (failure) {
      setReviewError(message(failure));
    } finally { setBusy(''); }
  };

  const reloadReview = async () => {
    setBusy('Reloading');
    try {
      const updated = await loadExecution(conversation.conversationId, execution.executionId);
      setReviewState(updated.currentCases.find(item => item.currentCase.caseRecordId === reviewState.currentCase.caseRecordId));
      setScenario('normal');
      setReviewError(null);
      return true;
    } catch (failure) {
      setReviewError(message(failure));
      return false;
    } finally { setBusy(''); }
  };

  const revise = () => {
    if (!selectedFeedback.length) return setValidation('Select at least one current feedback item for the revision.');
    setValidation('');
    const selected = reviews.filter(item => selectedFeedback.includes(item.feedbackId));
    const caseIds = [...new Set(selected.map(item => item.caseRecordId))];
    const expectedVersions = caseIds.map(caseRecordId => {
      const state = execution.currentCases.find(item => item.currentCase.caseRecordId === caseRecordId);
      return { caseRecordId, caseVersion: state.caseVersion, reviewVersion: state.reviewVersion };
    });
    const request = { ...execution.request, parentExecutionId: execution.executionId,
      feedbackIds: selectedFeedback, expectedVersions };
    run(isMock ? 'Generating mock revision' : 'Generating revision', async () => {
      const result = await submitOperation({ kind: 'generation', conversationId: conversation.conversationId, body: request });
      await loadExecutions(conversation.conversationId);
      await loadExecution(conversation.conversationId, result.execution.executionId);
      if (!isMock && result.execution.status === 'completed') await refreshMemory(conversation.conversationId);
    });
  };

  return <Box sx={{ maxWidth: 1200, mx: 'auto' }}>
    <Typography variant="h5" gutterBottom>Persistent Generation{isMock ? ' — Mock Preview' : ''}</Typography>
    <Alert severity={isMock ? 'warning' : 'info'} sx={{ mb: 2 }}>
      {isMock
        ? 'Mock only: no backend, MongoDB, Jira or model calls. Demo conversations survive navigation in this tab but are lost on refresh.'
        : 'Trusted local use only. Pending request details are temporarily kept in this browser tab for safe retry and cleared after confirmation.'}
    </Alert>
    {pending && <Alert severity="warning" sx={{ mb: 2 }}>
      A {pending.kind} request may still be processing. Retry uses the same request and idempotency key.
      {pending.executionId && ` Execution: ${pending.executionId}`}
      <Box><Button onClick={retryPending} disabled={Boolean(busy)}>Retry pending request</Button>
        {pending.kind === 'generation' && pending.executionId && (polling
          ? <Button onClick={() => setPolling(false)}>Stop status checks</Button>
          : <Button onClick={() => setPolling(true)}>Resume status checks</Button>)}
      </Box>
    </Alert>}
    <Stack spacing={2}>
      <Card><CardContent><Stack spacing={2}>
        <Typography variant="h6">1. Conversation</Typography>
        <TextField select label="Source for new conversation" value={sourceType} disabled={Boolean(busy)}
          onChange={event => setSourceType(event.target.value)} fullWidth>
          <MenuItem value="text">Free-text story</MenuItem><MenuItem value="jira">Ingested Jira story</MenuItem>
        </TextField>
        <Button variant="outlined" disabled={Boolean(busy) || Boolean(pending) || recoveryBlocked} onClick={createConversation}>New {isMock ? 'mock ' : ''}conversation</Button>
        <Typography variant="subtitle2">Conversation history</Typography>
        {!isMock && <Button disabled={Boolean(busy)} onClick={() => run('Refreshing conversations', () => refreshConversations())}>Refresh history</Button>}
        {loadingConversations ? <Typography role="status">Loading conversations…</Typography> :
          !conversations.length && <Typography>No {isMock ? 'mock ' : ''}conversations yet.</Typography>}
        {conversations.map(item => <Button key={item.conversationId} variant={conversation?.conversationId === item.conversationId ? 'contained' : 'text'}
          disabled={Boolean(busy)} onClick={() => selectConversation(item)}>
          {item.title || `${item.sourceType} conversation`} · {item.conversationId}
        </Button>)}
        {conversationCursor && <Button disabled={Boolean(busy)} onClick={() => run('Loading conversations', () => refreshConversations(conversationCursor))}>More conversations</Button>}
        {conversation && !isMock && <Box>
          <Typography variant="subtitle2">Conversation memory</Typography>
          {!messages.length && <Typography variant="body2">No saved messages yet.</Typography>}
          {messages.map(item => <details key={item.memoryRecordId}>
            <summary>{item.role} · {new Date(item.createdAt).toLocaleString()}</summary>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.content}</Typography>
          </details>)}
          {messagesCursor && <Button disabled={Boolean(busy)} onClick={() => run('Loading earlier messages', async () => {
            const result = await service.getConversation(conversation.conversationId, messagesCursor);
            setMessages(previous => [...result.messages, ...previous]);
            setMessagesCursor(result.nextCursor);
          })}>Earlier messages</Button>}
        </Box>}
      </Stack></CardContent></Card>

      <Card><CardContent><Stack spacing={2}>
        <Typography variant="h6">2. Generate</Typography>
        <Typography variant="body2">Selected conversation: {conversation?.conversationId || 'None'}</Typography>
        {conversation && sourceType !== conversation.sourceType && <Alert severity="info">Select the current conversation again or create a new conversation for the chosen source.</Alert>}
        {sourceType === 'text'
          ? <TextField label="User story or query" value={query} onChange={event => setQuery(event.target.value)} multiline minRows={3} inputProps={{ maxLength: 30000 }} fullWidth />
          : <TextField label="Ingested Jira story key" helperText="Ingest the Jira story using the existing workflow first." value={storyKey} onChange={event => setStoryKey(event.target.value)} fullWidth />}
        <TextField select label="Generation mode" value={mode} onChange={event => setMode(event.target.value)}>
          <MenuItem value="rag">With RAG</MenuItem><MenuItem value="baseline">Without RAG — baseline</MenuItem>
        </TextField>
        <TextField select label="Case count" value={countMode} onChange={event => setCountMode(event.target.value)}>
          <MenuItem value="auto">Automatic</MenuItem><MenuItem value="custom">Custom</MenuItem>
        </TextField>
        {countMode === 'custom' && <TextField label="Number of cases" type="number" value={count}
          inputProps={{ min: 1, max: 50, step: 1 }} onChange={event => setCount(event.target.value)} />}
        {isMock && <TextField select label="Mock scenario" value={scenario} onChange={event => setScenario(event.target.value)}>
          {demoStates.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
        </TextField>}
        {validation && <Alert severity="error" role="alert">{validation}</Alert>}
        {error && <Alert severity="error" role="alert">{error.message}
          {error.retryAfter && ` Retry after ${error.retryAfter} seconds.`}
          {error.correlationId && ` Reference: ${error.correlationId}`}
          {error.code === 'VERSION_CONFLICT' && conversation && execution && <Box>
            <Button onClick={() => run('Reloading execution', () => loadExecution(conversation.conversationId, execution.executionId))}>
              Reload execution
            </Button>
          </Box>}
        </Alert>}
        <Typography role="status" aria-live="polite">{busy || 'Ready'}</Typography>
        <Button variant="contained" disabled={Boolean(busy) || Boolean(pending) || recoveryBlocked || !conversation || sourceType !== conversation.sourceType} onClick={generate}>Generate {isMock ? 'mock ' : ''}cases</Button>
      </Stack></CardContent></Card>

      <Card><CardContent><Stack spacing={2}>
        <Typography variant="h6">3. Executions and reviews</Typography>
        {!executions.length && <Typography>No {isMock ? 'mock ' : ''}executions yet.</Typography>}
        {executions.map(item => <Button key={item.executionId} disabled={Boolean(busy)}
          variant={execution?.executionId === item.executionId ? 'contained' : 'text'}
          onClick={() => run('Loading execution', () => loadExecution(conversation.conversationId, item.executionId))}>
          {item.status} · {item.revision ? `Revision ${item.revision.iteration}` : 'Original'} · {item.executionId}
        </Button>)}
        {executionCursor && <Button disabled={Boolean(busy)} onClick={() => run('Loading executions', () => loadExecutions(conversation.conversationId, executionCursor))}>More executions</Button>}
        {execution && <>
          <Divider />
          <Typography variant="subtitle1">Selected execution: {execution.executionId}</Typography>
          <Typography variant="body2">Status: {execution.status}{execution.errorCode ? ` · ${execution.errorCode}` : ''}</Typography>
          {execution.result && <>
          <Typography variant="body2">{execution.result.generation.provider} / {execution.result.generation.model} · {new Date(execution.result.timestamp).toLocaleString()}</Typography>
          {execution.result.generation.fallbackUsed && <Alert severity="warning">{isMock ? 'Mock provider' : 'Provider'} fallback was used.</Alert>}
          {execution.result.generation.historyTruncated && <Alert severity="warning">Conversation history was truncated for this generation.</Alert>}
          {execution.result.generation.contextTruncated && <Alert severity="warning">Retrieved context was truncated for this generation.</Alert>}
          {execution.result.generation.mode === 'baseline' && <Alert severity="info">Baseline: no RAG context was requested.</Alert>}
          {execution.result.context.warnings.map(warning => <Alert key={warning} severity="warning">Context warning: {warning}</Alert>)}
          </>}
          {parent && <Box><Typography variant="subtitle1">Previous execution: {parent.executionId}</Typography>
            {(parent.currentCases || []).map(item => <Box key={item.currentCase.caseRecordId} sx={{ mb: 1 }}><CaseDetails item={item.currentCase} /></Box>)}
          </Box>}
          {execution.revision && <Box>
            <Typography>Revision {execution.revision.iteration} · {execution.revision.selected.length} feedback item(s) selected</Typography>
            {execution.revision.selected.map(item => <Typography variant="body2" key={item.feedbackId}>
              {item.action}: {item.feedback || '(no feedback)'} · case v{item.caseVersion} · review v{item.reviewVersion}
            </Typography>)}
          </Box>}
          {(execution.currentCases || []).map(state => <Box key={state.currentCase.caseRecordId} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
            <CaseDetails item={state.currentCase} />
            <Chip size="small" label={`${state.status} · case v${state.caseVersion} · review v${state.reviewVersion}`} sx={{ my: 1 }} />
            <Box><Button disabled={Boolean(busy) || Boolean(pending) || recoveryBlocked} onClick={() => { setReviewError(null); setReviewState(state); }}>Review case</Button></Box>
          </Box>)}
          <Typography variant="subtitle1">Select feedback for a revision</Typography>
          {!reviews.length && <Typography>No review feedback yet.</Typography>}
          {reviews.map(review => {
            const state = execution.currentCases.find(item => item.currentCase.caseRecordId === review.caseRecordId);
            const current = state && state.caseVersion === review.caseVersion;
            return <FormControlLabel key={review.feedbackId} control={<Checkbox checked={selectedFeedback.includes(review.feedbackId)}
              disabled={!current || Boolean(busy)} onChange={event => setSelectedFeedback(previous => event.target.checked
                ? [...previous, review.feedbackId] : previous.filter(id => id !== review.feedbackId))} />}
              label={`${review.action}: ${review.feedback || '(no feedback)'}${current ? '' : ' (older case version)'}`} />;
          })}
          {reviewsCursor && <Button disabled={Boolean(busy)} onClick={() => run('Loading reviews', async () => {
            const result = await service.getExecution(conversation.conversationId, execution.executionId, reviewsCursor);
            setReviews(previous => [...previous, ...result.reviews]);
            setReviewsCursor(result.reviewsNextCursor);
          })}>More reviews</Button>}
          <Button variant="outlined" disabled={Boolean(busy) || Boolean(pending) || recoveryBlocked || !reviews.length} onClick={revise}>Generate {isMock ? 'mock ' : ''}revision</Button>
        </>}
      </Stack></CardContent></Card>
    </Stack>
    {reviewState && <CaseReview state={reviewState} onClose={() => setReviewState(null)} onSave={saveReview}
      onReload={reloadReview} onDirtyChange={onUnsavedChangesChange} busy={Boolean(busy)} error={reviewError} isMock={isMock} />}
  </Box>;
}
