import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Stack, TextField, Typography
} from '@mui/material';

const editable = [
  ['testCaseTitle', 'Title'], ['module', 'Module'], ['testCaseDescription', 'Description'],
  ['preconditions', 'Preconditions'], ['testSteps', 'Steps (one per line)'],
  ['expectedResults', 'Expected results']
];

export default function CaseReview({ state, onClose, onSave, onReload, onDirtyChange, busy, error, isMock = true }) {
  const [action, setAction] = useState('approve');
  const [feedback, setFeedback] = useState('');
  const [fields, setFields] = useState(() => ({ ...state.currentCase }));
  const [dirty, setDirty] = useState(false);
  const [validation, setValidation] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = event => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const close = () => {
    if (busy || (dirty && !window.confirm('Discard the unsaved review?'))) return;
    onClose();
  };

  const submit = () => {
    const steps = String(fields.testSteps).split(/\r?\n/).map(step => step.trim()).filter(Boolean);
    if (action === 'reject' && !feedback.trim()) {
      setValidation('A reason is required to reject a case.');
      return;
    }
    if (feedback.length > 2000) {
      setValidation('Feedback must be at most 2,000 characters.');
      return;
    }
    if (action === 'edit' && (editable.filter(([key]) => key !== 'testSteps').some(([key]) => !fields[key]?.trim()) ||
        steps.length < 5 || steps.length > 8 || steps.some(step => !step.replace(/^\d+[.)]\s*/, '').trim()))) {
      setValidation('Complete all fields and provide 5–8 nonempty steps.');
      return;
    }
    setValidation('');
    const editedCase = action === 'edit' ? {
      testCaseTitle: fields.testCaseTitle, module: fields.module, testCaseDescription: fields.testCaseDescription,
      preconditions: fields.preconditions, testSteps: steps, expectedResults: fields.expectedResults,
      priority: fields.priority, testType: fields.testType
    } : undefined;
    onSave({ action, feedback: feedback.trim(), expectedCaseVersion: state.caseVersion,
      expectedReviewVersion: state.reviewVersion, ...(editedCase ? { editedCase } : {}) });
  };

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="mock-review-title">
      <DialogTitle id="mock-review-title">Review {state.currentCase.testCaseId}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2">Case version {state.caseVersion}, review version {state.reviewVersion}.</Typography>
          {error && <Alert severity="error">
            {error.message} {error.correlationId && `Reference: ${error.correlationId}`}
            {error.retryAfter && ` Retry after ${error.retryAfter} seconds.`}
            {error.code === 'VERSION_CONFLICT' && <Box><Button onClick={async () => {
              if (await onReload()) setShowCurrent(true);
            }}>Reload current version</Button></Box>}
          </Alert>}
          {validation && <Alert severity="error" role="alert">{validation}</Alert>}
          {showCurrent && <Alert severity="info">
            Your draft is unchanged. Compare it with the latest saved case before saving.
            {editable.map(([key, label]) => <Typography key={key} variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
              {label}: {state.currentCase[key]}
            </Typography>)}
            <Typography variant="body2">Priority: {state.currentCase.priority} · Type: {state.currentCase.testType}</Typography>
          </Alert>}
          <TextField select label="Decision" value={action} onChange={event => { setAction(event.target.value); setDirty(true); }} fullWidth>
            <MenuItem value="approve">Approve</MenuItem>
            <MenuItem value="reject">Reject</MenuItem>
            <MenuItem value="edit">Edit</MenuItem>
          </TextField>
          <TextField label={action === 'reject' ? 'Feedback reason (required)' : 'Feedback (optional)'}
            value={feedback} onChange={event => { setFeedback(event.target.value); setDirty(true); }}
            multiline minRows={2} fullWidth inputProps={{ maxLength: 2000 }} />
          {action === 'edit' && <>
            <Alert severity="info">Editing creates a new pending case version; earlier decisions are retained.</Alert>
            {editable.map(([key, label]) => <TextField key={key} label={label} value={fields[key] || ''}
              multiline={['testSteps', 'testCaseDescription', 'expectedResults'].includes(key)}
              minRows={key === 'testSteps' ? 5 : undefined} fullWidth
              onChange={event => { setFields({ ...fields, [key]: event.target.value }); setDirty(true); }} />)}
            <TextField select label="Priority" value={fields.priority} onChange={event => { setFields({ ...fields, priority: event.target.value }); setDirty(true); }}>
              {['P1', 'P2', 'P3'].map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
            </TextField>
            <TextField select label="Test type" value={fields.testType} onChange={event => { setFields({ ...fields, testType: event.target.value }); setDirty(true); }}>
              {['Functional', 'Integration'].map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}
            </TextField>
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={busy}>{busy ? 'Saving…' : `Save ${isMock ? 'mock ' : ''}review`}</Button>
      </DialogActions>
    </Dialog>
  );
}
