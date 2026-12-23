import React, { useState } from 'react';
import {
  Paper,
  Typography,
  Box,
  Button,
  Alert,
  CircularProgress,
  TextField,
  Card,
  CardContent,
  CardHeader,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Chip,
  Grid,
  Step,
  Stepper,
  StepLabel,
  Fade,
  LinearProgress,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Avatar,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  Divider
} from '@mui/material';
import {
  CloudUpload as CloudUploadIcon,
  CheckCircle as CheckCircleIcon,
  Error as ErrorIcon,
  Description as DescriptionIcon,
  InsertDriveFile as FileIcon,
  Transform as TransformIcon,
  Refresh as RefreshIcon,
  FiberManualRecord as DotIcon,
  Storage as StorageIcon
} from '@mui/icons-material';
import { useSnackbar } from 'notistack';
import axios from 'axios';

const API_BASE = '/api';

// Data type configurations
const dataTypeConfig = {
  testcases: {
    label: 'Test Cases',
    defaultSheet: 'testcases',
    columns: [
      'Module',
      'Test ID',
      'Pre-Requisites',
      'Test Title',
      'Test Case Description',
      'Test Steps',
      'Expected Results',
      'Automation/Manual',
      'Priority',
      'Created By',
      'Created Date',
      'Last modified date',
      'Risk',
      'Version',
      'Type'
    ]
  },
  userstories: {
    label: 'User Stories',
    defaultSheet: 'stories',
    columns: [
      'Story ID / Key',
      'Summary / Title',
      'Description',
      'Status',
      'Priority',
      'Assignee',
      'Reporter',
      'Story Points',
      'Components',
      'Labels',
      'Sprint',
      'Epic',
      'Acceptance Criteria',
      'Created Date',
      'Updated Date'
    ]
  }
};

function ConvertToJson({ onOpenPersistent }) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [dataType, setDataType] = useState('testcases');
  const [sheetName, setSheetName] = useState(dataTypeConfig.testcases.defaultSheet);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [activeStep, setActiveStep] = useState(0);
  const [jiraConfig, setJiraConfig] = useState({
    baseUrl: '',
    email: '',
    apiToken: '',
    projectKey: '',
    maxResults: 100
  });
  const [jiraPreviewStatus, setJiraPreviewStatus] = useState('not-started');
  const [jiraPreviewStories, setJiraPreviewStories] = useState([]);
  const [ingestionDialogOpen, setIngestionDialogOpen] = useState(false);
  const [ingestionStatus, setIngestionStatus] = useState('not-started');
  const [generationDialogOpen, setGenerationDialogOpen] = useState(false);
  const [selectedStoryKey, setSelectedStoryKey] = useState('');
  const [generationDialogStoryKey, setGenerationDialogStoryKey] = useState('');
  const [generationStatus, setGenerationStatus] = useState('not-started');
  const [generationCountMode, setGenerationCountMode] = useState('auto');
  const [requestedTestCaseCount, setRequestedTestCaseCount] = useState(6);
  const [generatedTestCases, setGeneratedTestCases] = useState([]);
  const [generationError, setGenerationError] = useState(null);
  const [generationMetadata, setGenerationMetadata] = useState(null);
  const [generationContextAvailable, setGenerationContextAvailable] = useState(null);
  const [jiraSessionId, setJiraSessionId] = useState(null);
  const [jiraProjects, setJiraProjects] = useState([]);
  const [resolvedJiraProject, setResolvedJiraProject] = useState(null);
  const { enqueueSnackbar } = useSnackbar();

  const handleDataTypeChange = (event) => {
    const newType = event.target.value;
    setDataType(newType);
    setSheetName(dataTypeConfig[newType].defaultSheet);
    setResult(null);
    setError(null);
    setSelectedFile(null);
    setActiveStep(newType === 'userstories' ? 1 : 0);
  };

  const handleJiraConfigChange = (field) => (event) => {
    setJiraConfig((current) => ({
      ...current,
      [field]: event.target.value
    }));
    if (field === 'projectKey') setResolvedJiraProject(null);
  };

  const validateJiraConfig = () => {
    if (!jiraConfig.baseUrl.trim()) return 'Jira base URL is required';
    if (!/^https?:\/\/.+/i.test(jiraConfig.baseUrl.trim())) return 'Jira base URL must start with https:// or http://';
    if (!jiraConfig.email.trim()) return 'Jira account email is required';
    if (!jiraConfig.apiToken.trim()) return 'Jira API token is required';
    if (!jiraConfig.projectKey.trim()) return 'Jira project key is required';
    if (!Number.isInteger(Number(jiraConfig.maxResults)) || Number(jiraConfig.maxResults) < 1) {
      return 'Maximum stories must be a positive number';
    }
    return null;
  };

  const handleValidateJira = async () => {
    const validationError = validateJiraConfig();
    if (validationError) {
      setError(validationError);
      enqueueSnackbar(validationError, { variant: 'error' });
      return;
    }

    setError(null);
    setJiraPreviewStatus('fetching');

    try {
      const requestConfig = { timeout: 20000 };
      const sessionResponse = await axios.post(`${API_BASE}/jira/sessions`, {
        baseUrl: jiraConfig.baseUrl.trim().replace(/\/+$/, ''),
        email: jiraConfig.email.trim(),
        apiToken: jiraConfig.apiToken,
        projectKey: jiraConfig.projectKey.trim(),
        maxResults: Number(jiraConfig.maxResults)
      }, requestConfig);
      const sessionId = sessionResponse.data.sessionId;
      setJiraSessionId(sessionId);

      const testResponse = await axios.post(`${API_BASE}/jira/sessions/${sessionId}/test`, {}, requestConfig);
      const projectsResponse = await axios.get(`${API_BASE}/jira/sessions/${sessionId}/projects`, requestConfig);

      setJiraProjects(projectsResponse.data.projects || []);
      setJiraPreviewStatus('ready');
      setIngestionStatus('not-started');
      setActiveStep(2);

      if (!testResponse.data.projectFound) {
        enqueueSnackbar(`Connected to Jira, but project ${jiraConfig.projectKey} was not found in accessible projects.`, { variant: 'warning' });
      } else {
        setResolvedJiraProject({
          key: testResponse.data.projectKey,
          name: testResponse.data.projectName
        });
        enqueueSnackbar(
          `Connected to Jira project ${testResponse.data.projectName || testResponse.data.projectKey}.`,
          { variant: 'success' }
        );
      }
    } catch (err) {
      setJiraPreviewStatus('error');
      setJiraSessionId(null);
      const message = err.code === 'ERR_NETWORK'
        ? 'Backend API is unavailable. Start the application with npm run dev, then retry Jira validation.'
        : err.response?.data?.error || 'Unable to connect to Jira';
      setError(message);
      enqueueSnackbar(message, { variant: 'error' });
    }
  };

  const handleFetchJiraStories = async () => {
    if (!jiraSessionId) {
      enqueueSnackbar('Test the Jira connection before fetching stories.', { variant: 'warning' });
      return;
    }

    setJiraPreviewStatus('fetching');
    setError(null);

    try {
      const response = await axios.post(
        `${API_BASE}/jira/sessions/${jiraSessionId}/stories`,
        {},
        { timeout: 30000 }
      );
      setJiraPreviewStories(response.data.userStories || []);
      setJiraPreviewStatus('ready');
      setActiveStep(2);
      enqueueSnackbar(`Fetched ${response.data.totalStories} Jira user stories.`, { variant: 'success' });
    } catch (err) {
      setJiraPreviewStatus('error');
      const message = err.response?.data?.error || 'Unable to fetch Jira user stories';
      setError(message);
      enqueueSnackbar(message, { variant: 'error' });
    }
  };

  const handleOpenIngestionDialog = () => {
    setIngestionDialogOpen(true);
  };

  const handleConfirmIngestion = async () => {
    setIngestionDialogOpen(false);
    if (!jiraSessionId) {
      setIngestionStatus('error');
      enqueueSnackbar('Create and test a Jira session before ingestion.', { variant: 'warning' });
      return;
    }

    setIngestionStatus('processing');
    try {
      const response = await axios.post(
        `${API_BASE}/jira/sessions/${jiraSessionId}/ingest`,
        {},
        { timeout: 300000 }
      );
      setIngestionStatus(response.data.failed === 0 ? 'completed' : 'partial');
      setJiraPreviewStatus('ready');
      if (response.data.failed > 0) {
        setError(`${response.data.failed} stories could not be ingested. Test case generation is available only for successfully ingested stories.`);
      }
      enqueueSnackbar(
        `MongoDB ingestion completed: ${response.data.upserted} added, ${response.data.modified} updated, ${response.data.failed} failed.`,
        { variant: response.data.failed === 0 ? 'success' : 'warning' }
      );
    } catch (err) {
      setIngestionStatus('error');
      const message = err.response?.data?.error || 'Unable to ingest Jira stories into MongoDB';
      setError(message);
      enqueueSnackbar(message, { variant: 'error' });
    }
  };

  const handleOpenGenerationDialog = () => {
    if (ingestionStatus !== 'completed') return;

    const defaultStoryKey = selectedStoryKey || (
      jiraPreviewStories.length === 1 ? jiraPreviewStories[0].key : ''
    );
    setGenerationDialogStoryKey(defaultStoryKey);
    setGenerationDialogOpen(true);
  };

  const handleConfirmGenerationStory = () => {
    const story = jiraPreviewStories.find((item) => item.key === generationDialogStoryKey);
    if (!story) {
      enqueueSnackbar('Select an ingested Jira story first.', { variant: 'warning' });
      return;
    }

    setGenerationDialogOpen(false);
    setSelectedStoryKey(story.key);
    setGenerationStatus('ready');
    setGeneratedTestCases([]);
    setGenerationError(null);
    setGenerationMetadata(null);
    setGenerationContextAvailable(null);
    enqueueSnackbar(`Selected ${story.key} for test case generation.`, { variant: 'success' });
  };

  const handleGenerateTestCases = async () => {
    if (!selectedStoryKey || ingestionStatus !== 'completed') {
      enqueueSnackbar('Select a successfully ingested Jira story first.', { variant: 'warning' });
      return;
    }
    const count = Number(requestedTestCaseCount);
    if (generationCountMode === 'custom' && (!Number.isInteger(count) || count < 1 || count > 50)) {
      enqueueSnackbar('Enter a whole number between 1 and 50.', { variant: 'warning' });
      return;
    }

    setGenerationStatus('generating');
    setGenerationError(null);
    setGeneratedTestCases([]);
    setGenerationMetadata(null);
    setGenerationContextAvailable(null);

    try {
      const response = await axios.post(
        `${API_BASE}/jira/test-cases/generate`,
        {
          storyKey: selectedStoryKey,
          countMode: generationCountMode,
          count: generationCountMode === 'custom' ? count : undefined
        },
        { timeout: 240000 }
      );
      const generatedCases = response.data.response?.newTestCases;
      if (!Array.isArray(generatedCases) || generatedCases.length === 0) {
        throw new Error('The generation service returned no test cases.');
      }

      setGeneratedTestCases(generatedCases);
      setGenerationMetadata(response.data.generation || null);
      setGenerationContextAvailable(response.data.context?.available ?? false);
      setGenerationStatus('completed');
      enqueueSnackbar(`Generated ${generatedCases.length} test cases for ${selectedStoryKey}.`, { variant: 'success' });
    } catch (err) {
      const message = err.response?.data?.error || err.message || 'Test case generation failed';
      setGenerationError(message);
      setGenerationStatus('error');
      enqueueSnackbar(message, { variant: 'error' });
    }
  };

  const handleFileSelect = (event) => {
    const file = event.target.files[0];
    if (file) {
      if (!file.name.match(/\.(xlsx|xls)$/i)) {
        enqueueSnackbar('Please select a valid Excel file (.xlsx or .xls)', { variant: 'error' });
        return;
      }
      setSelectedFile(file);
      setResult(null);
      setError(null);
      setActiveStep(1);
      enqueueSnackbar('File selected successfully', { variant: 'success' });
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      enqueueSnackbar('Please select a file first', { variant: 'error' });
      return;
    }

    if (!sheetName.trim()) {
      enqueueSnackbar('Please enter a sheet name', { variant: 'error' });
      return;
    }

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('sheetName', sheetName);
    formData.append('dataType', dataType);

    setUploading(true);
    setError(null);
    setResult(null);
    setActiveStep(2);

    try {
      const response = await axios.post(`${API_BASE}/upload-excel`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      setResult(response.data);
      setActiveStep(3);
      enqueueSnackbar(`${dataTypeConfig[dataType].label} converted successfully!`, { variant: 'success' });
    } catch (err) {
      const errorMessage = err.response?.data?.error || 'Upload failed';
      setError(errorMessage);
      setActiveStep(1);
      enqueueSnackbar(errorMessage, { variant: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const resetForm = () => {
    if (jiraSessionId) {
      axios.delete(`${API_BASE}/jira/sessions/${jiraSessionId}`).catch(() => {});
    }
    setSelectedFile(null);
    setDataType('testcases');
    setSheetName(dataTypeConfig.testcases.defaultSheet);
    setResult(null);
    setError(null);
    setJiraConfig({
      baseUrl: '',
      email: '',
      apiToken: '',
      projectKey: '',
      maxResults: 100
    });
    setJiraPreviewStatus('not-started');
    setJiraPreviewStories([]);
    setIngestionStatus('not-started');
    setGenerationDialogOpen(false);
    setSelectedStoryKey('');
    setGenerationDialogStoryKey('');
    setGenerationStatus('not-started');
    setGenerationCountMode('auto');
    setRequestedTestCaseCount(6);
    setGeneratedTestCases([]);
    setGenerationError(null);
    setGenerationMetadata(null);
    setGenerationContextAvailable(null);
    setJiraSessionId(null);
    setJiraProjects([]);
    setResolvedJiraProject(null);
    setIngestionDialogOpen(false);
    setActiveStep(0);
    enqueueSnackbar('Form reset', { variant: 'info' });
  };

  const currentConfig = dataTypeConfig[dataType];
  const activeSteps = dataType === 'userstories'
    ? ['Select User Stories', 'Configure Jira', 'Fetch & Ingest']
    : ['Select File', 'Configure', 'Convert'];
  const hasValidTestCaseCount = Number.isInteger(Number(requestedTestCaseCount)) &&
    Number(requestedTestCaseCount) >= 1 &&
    Number(requestedTestCaseCount) <= 50;

  return (
    <Box sx={{ maxWidth: 1200, mx: 'auto' }}>
      {/* Page Header */}
      <Box sx={{ mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1 }}>
          <Box
            sx={{
              width: 38,
              height: 38,
              borderRadius: '9999px',
              bgcolor: 'rgba(79, 70, 229, 0.08)',
              border: '1px solid rgba(79, 70, 229, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'primary.main',
            }}
          >
            <TransformIcon sx={{ fontSize: '1.15rem' }} />
          </Box>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>
              Convert Excel to JSON
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Upload Excel files (Test Cases or User Stories) and convert them to structured JSON.
            </Typography>
          </Box>
        </Box>
      </Box>

      {/* Progress Stepper */}
      <Paper
        elevation={0}
        sx={{
          p: 3,
          mb: 3,
          border: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Stepper activeStep={activeStep} alternativeLabel>
          {activeSteps.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>
        {uploading && <LinearProgress sx={{ mt: 2 }} />}
      </Paper>

      <Grid container spacing={3}>
        {/* Upload Section */}
        <Grid item xs={12} md={8}>
          <Card elevation={0}>
            <CardHeader
              title="File Upload"
              subheader="Select data type and configure your Excel file"
              avatar={
                <Avatar sx={{ bgcolor: 'primary.main', width: 36, height: 36 }}>
                  <CloudUploadIcon sx={{ fontSize: '1.1rem' }} />
                </Avatar>
              }
              titleTypographyProps={{ fontWeight: 700, fontSize: '1rem' }}
            />
            <CardContent>
              {/* Data Type Selector */}
              <FormControl fullWidth sx={{ mb: 3 }}>
                <InputLabel id="data-type-label">Data Type</InputLabel>
                <Select
                  labelId="data-type-label"
                  id="data-type-select"
                  value={dataType}
                  label="Data Type"
                  onChange={handleDataTypeChange}
                >
                  <MenuItem value="testcases">
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip label="TC" size="small" color="primary" sx={{ minWidth: 40 }} />
                      Test Cases
                    </Box>
                  </MenuItem>
                  <MenuItem value="userstories">
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip label="US" size="small" color="secondary" sx={{ minWidth: 40 }} />
                      User Stories
                    </Box>
                  </MenuItem>
                </Select>
              </FormControl>

              {dataType === 'testcases' ? (
                <Box sx={{ mb: 3 }}>
                  <input
                    accept=".xlsx,.xls"
                    style={{ display: 'none' }}
                    id="excel-file-upload"
                    type="file"
                    onChange={handleFileSelect}
                  />
                  <label htmlFor="excel-file-upload">
                    <Button
                      variant="outlined"
                      component="span"
                      startIcon={<CloudUploadIcon />}
                      size="large"
                      fullWidth
                      sx={{
                        py: 3,
                        borderStyle: 'dashed',
                        borderWidth: '2px',
                        borderColor: 'primary.main',
                        bgcolor: 'rgba(99, 102, 241, 0.04)',
                        '&:hover': {
                          borderStyle: 'dashed',
                          borderWidth: '2px',
                          bgcolor: 'rgba(99, 102, 241, 0.08)',
                        }
                      }}
                    >
                      <Box sx={{ textAlign: 'center' }}>
                        <Typography variant="body1" fontWeight={600}>
                          Select Excel File ({currentConfig.label})
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                          Accepts .xlsx and .xls files
                        </Typography>
                      </Box>
                    </Button>
                  </label>
                </Box>
              ) : (
                <Box sx={{ mb: 3 }}>
                  <Alert severity="info" sx={{ mb: 2 }}>
                    Jira credentials are used only for the integration session. API storage and Jira connectivity are enabled in the API phases.
                  </Alert>
                  <Grid container spacing={2}>
                    <Grid item xs={12}>
                      <TextField
                        label="Jira Base URL"
                        value={jiraConfig.baseUrl}
                        onChange={handleJiraConfigChange('baseUrl')}
                        placeholder="https://your-domain.atlassian.net"
                        variant="outlined"
                        fullWidth
                        required
                        inputProps={{ 'aria-label': 'Jira base URL' }}
                        helperText="The Atlassian site URL, without a trailing /"
                      />
                    </Grid>
                    <Grid item xs={12} sm={6}>
                      <TextField
                        label="Jira Account Email"
                        value={jiraConfig.email}
                        onChange={handleJiraConfigChange('email')}
                        placeholder="name@company.com"
                        variant="outlined"
                        fullWidth
                        required
                        type="email"
                        inputProps={{ 'aria-label': 'Jira account email', autoComplete: 'username' }}
                      />
                    </Grid>
                    <Grid item xs={12} sm={6}>
                      <TextField
                        label="Jira API Token"
                        value={jiraConfig.apiToken}
                        onChange={handleJiraConfigChange('apiToken')}
                        placeholder="API token"
                        variant="outlined"
                        fullWidth
                        required
                        type="password"
                        inputProps={{ 'aria-label': 'Jira API token', autoComplete: 'current-password' }}
                        helperText="Use an Atlassian API token, not an account password"
                      />
                    </Grid>
                    <Grid item xs={12} sm={8}>
                      <TextField
                        label="Project Key or Name"
                        value={jiraConfig.projectKey}
                        onChange={handleJiraConfigChange('projectKey')}
                        placeholder="PROJ"
                        variant="outlined"
                        fullWidth
                        required
                        inputProps={{ 'aria-label': 'Jira project key or name' }}
                        helperText="Enter a Jira project key or project name"
                      />
                    </Grid>
                    <Grid item xs={12} sm={4}>
                      <TextField
                        label="Maximum Stories"
                        value={jiraConfig.maxResults}
                        onChange={handleJiraConfigChange('maxResults')}
                        variant="outlined"
                        fullWidth
                        required
                        type="number"
                        inputProps={{ 'aria-label': 'Maximum stories', min: 1, max: 1000 }}
                      />
                    </Grid>
                  </Grid>
                  <Button
                    variant="contained"
                    onClick={handleValidateJira}
                    size="large"
                    fullWidth
                    sx={{ mt: 2 }}
                  >
                    Validate Jira Configuration
                  </Button>

                  {jiraPreviewStatus !== 'not-started' && (
                    <Card
                      variant="outlined"
                      sx={{ mt: 3 }}
                      aria-busy={jiraPreviewStatus === 'fetching'}
                    >
                      <CardHeader
                        title="Fetch and Preview"
                        subheader={`Project ${resolvedJiraProject?.name || jiraConfig.projectKey} · Maximum ${jiraConfig.maxResults} stories`}
                        titleTypographyProps={{ fontWeight: 700, fontSize: '0.9375rem' }}
                      />
                      <CardContent>
                        <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
                          <Button
                            variant="contained"
                            onClick={handleFetchJiraStories}
                            startIcon={jiraPreviewStatus === 'fetching' ? <CircularProgress size={18} color="inherit" /> : <RefreshIcon />}
                          >
                            Fetch User Stories
                          </Button>
                          <Chip
                            label={jiraPreviewStories.length > 0
                              ? `${jiraPreviewStories.length} stories ready`
                              : jiraPreviewStatus === 'error'
                                ? 'Connection or fetch error'
                                : 'Ready for connection'}
                            color={jiraPreviewStories.length > 0 ? 'success' : 'default'}
                            variant="outlined"
                          />
                        </Box>

                        {jiraPreviewStories.length === 0 ? (
                          <Alert severity="info">
                            Fetching will retrieve Story issues and prepare a review table before MongoDB ingestion.
                          </Alert>
                        ) : (
                          <Table size="small" aria-label="Jira user stories preview">
                            <TableHead>
                              <TableRow>
                                <TableCell>Key</TableCell>
                                <TableCell>Summary</TableCell>
                                <TableCell>Status</TableCell>
                                <TableCell>Assignee</TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {jiraPreviewStories.map((story) => (
                                <TableRow key={story.key}>
                                  <TableCell>{story.key}</TableCell>
                                  <TableCell>{story.summary}</TableCell>
                                  <TableCell>{story.status?.name || story.status || 'Unknown'}</TableCell>
                                  <TableCell>{story.assignee?.displayName || 'Unassigned'}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        )}

                        <Divider sx={{ my: 3 }} />

                        <Alert severity="warning" sx={{ mb: 2 }}>
                          Review the fetched stories before confirming. Confirmation starts embedding generation and MongoDB upsert.
                        </Alert>
                        <Button
                          variant="contained"
                          color="secondary"
                          onClick={handleOpenIngestionDialog}
                          disabled={jiraPreviewStories.length === 0 || ingestionStatus === 'processing'}
                          startIcon={<StorageIcon />}
                        >
                          Continue to MongoDB Ingestion
                        </Button>
                        {ingestionStatus === 'processing' && (
                          <Alert severity="info" sx={{ mt: 2 }}>
                            Generating embeddings and upserting Jira stories into MongoDB...
                          </Alert>
                        )}
                        {ingestionStatus === 'completed' && (
                          <Box sx={{ mt: 2 }}>
                            <Alert severity="success" sx={{ mb: 2 }}>
                              MongoDB ingestion completed successfully. Select an ingested story to generate test cases.
                            </Alert>
                            <Button
                              variant="contained"
                              onClick={handleOpenGenerationDialog}
                              startIcon={<TransformIcon />}
                              disabled={jiraPreviewStories.length === 0}
                            >
                              Generate Test Cases
                            </Button>
                            {selectedStoryKey && (
                              <Chip
                                label={`Selected: ${selectedStoryKey}`}
                                color="primary"
                                variant="outlined"
                                sx={{ ml: 1 }}
                              />
                            )}
                            {selectedStoryKey && onOpenPersistent && (
                              <Button sx={{ ml: 1 }} variant="outlined"
                                onClick={() => onOpenPersistent({ sourceType: 'jira', storyKey: selectedStoryKey })}>
                                Open in Persistent Generation
                              </Button>
                            )}
                            {selectedStoryKey && (
                              <Card
                                variant="outlined"
                                sx={{ mt: 3 }}
                                aria-busy={generationStatus === 'generating'}
                              >
                                <CardHeader
                                  title="Test Case Generation"
                                  subheader={`Source story: ${jiraPreviewStories.find((story) => story.key === selectedStoryKey)?.summary || selectedStoryKey}`}
                                  titleTypographyProps={{ fontWeight: 700, fontSize: '0.9375rem' }}
                                />
                                <CardContent>
                                  <Alert severity="info" sx={{ mb: 2 }}>
                                    This original generator does not save conversations, executions, or feedback in the persistent collections.
                                    {onOpenPersistent ? (
                                      <>
                                        {' '}To save and review cases, open the persistent workspace and generate them there.
                                        Existing results are not transferred.
                                        <Box>
                                          <Button color="inherit" size="small"
                                            onClick={() => onOpenPersistent({ sourceType: 'jira', storyKey: selectedStoryKey })}>
                                            Open Persistent Generation
                                          </Button>
                                        </Box>
                                      </>
                                    ) : ' Enable the persistent workspace to generate and review saved cases.'}
                                  </Alert>
                                  <Grid container spacing={2} alignItems="center" sx={{ mb: 2 }}>
                                    <Grid item xs={12} sm={5}>
                                      <FormControl fullWidth size="small">
                                        <InputLabel id="generation-count-mode-label">Test Case Count</InputLabel>
                                        <Select
                                          labelId="generation-count-mode-label"
                                          id="generation-count-mode"
                                          value={generationCountMode}
                                          label="Test Case Count"
                                          onChange={(event) => setGenerationCountMode(event.target.value)}
                                        >
                                          <MenuItem value="auto">AI determine count</MenuItem>
                                          <MenuItem value="custom">Set count</MenuItem>
                                        </Select>
                                      </FormControl>
                                    </Grid>
                                    {generationCountMode === 'custom' && (
                                      <Grid item xs={12} sm={3}>
                                        <TextField
                                          label="Number of cases"
                                          type="number"
                                          size="small"
                                          fullWidth
                                          value={requestedTestCaseCount}
                                          onChange={(event) => setRequestedTestCaseCount(event.target.value)}
                                          error={!hasValidTestCaseCount}
                                          helperText={!hasValidTestCaseCount ? 'Enter a whole number from 1 to 50' : ' '}
                                          inputProps={{ min: 1, max: 50 }}
                                        />
                                      </Grid>
                                    )}
                                    <Grid item xs={12} sm={generationCountMode === 'custom' ? 4 : 7}>
                                      <Button
                                        variant="contained"
                                        fullWidth
                                        startIcon={generationStatus === 'generating'
                                          ? <CircularProgress size={18} color="inherit" />
                                          : <TransformIcon />}
                                        onClick={handleGenerateTestCases}
                                        disabled={generationStatus === 'generating' ||
                                          (generationCountMode === 'custom' && !hasValidTestCaseCount)}
                                        aria-label={`Generate test cases for ${selectedStoryKey}`}
                                      >
                                        {generationStatus === 'generating' ? 'Generating...' : 'Generate Test Cases'}
                                      </Button>
                                    </Grid>
                                  </Grid>

                                  {generationStatus === 'generating' && (
                                    <Box sx={{ mb: 2 }} role="status" aria-live="polite">
                                      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                                        Finding relevant examples and generating test cases for {selectedStoryKey}...
                                      </Typography>
                                      <LinearProgress />
                                    </Box>
                                  )}
                                  {generationError && (
                                    <Alert
                                      severity="error"
                                      sx={{ mb: 2 }}
                                      action={
                                        <Button
                                          color="inherit"
                                          size="small"
                                          onClick={handleGenerateTestCases}
                                          disabled={generationStatus === 'generating'}
                                        >
                                          Retry
                                        </Button>
                                      }
                                    >
                                      {generationError}
                                    </Alert>
                                  )}
                                  {generationStatus === 'completed' && generationMetadata && (
                                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
                                      <Chip label={`${generationMetadata.generatedCount} generated`} color="success" size="small" />
                                      <Chip label={`${generationMetadata.provider} · ${generationMetadata.model}`} variant="outlined" size="small" />
                                      <Chip
                                        label={generationContextAvailable
                                          ? 'Grounded with MongoDB examples'
                                          : 'Generated without matching MongoDB examples'}
                                        color={generationContextAvailable ? 'primary' : 'warning'}
                                        variant="outlined"
                                        size="small"
                                      />
                                      {generationMetadata.fallbackUsed && (
                                        <Chip label="Fallback model used" color="warning" size="small" />
                                      )}
                                    </Box>
                                  )}

                                  <Typography variant="subtitle2" sx={{ mb: 1 }}>
                                    Generated Test Cases
                                  </Typography>
                                  {generatedTestCases.length > 0 ? (
                                    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 420, overflowX: 'auto' }}>
                                      <Table stickyHeader size="small" aria-label="Generated test cases" sx={{ minWidth: 1050 }}>
                                        <TableHead>
                                          <TableRow>
                                            {['ID', 'Title', 'Module', 'Priority', 'Type', 'Preconditions', 'Test Steps', 'Expected Results'].map((column) => (
                                              <TableCell key={column} sx={{ fontWeight: 700 }}>{column}</TableCell>
                                            ))}
                                          </TableRow>
                                        </TableHead>
                                        <TableBody>
                                          {generatedTestCases.map((testCase, index) => (
                                            <TableRow key={testCase.testCaseId || index} hover>
                                              <TableCell>{testCase.testCaseId || testCase.id}</TableCell>
                                              <TableCell>{testCase.testCaseTitle || testCase.title}</TableCell>
                                              <TableCell>{testCase.module || 'General'}</TableCell>
                                              <TableCell>{testCase.priority || 'P2'}</TableCell>
                                              <TableCell>{testCase.testType || testCase.type || 'Functional'}</TableCell>
                                              <TableCell>{testCase.preconditions || testCase.testCaseDescription || 'N/A'}</TableCell>
                                              <TableCell sx={{ whiteSpace: 'pre-wrap', minWidth: 220 }}>{Array.isArray(testCase.testSteps) ? testCase.testSteps.join('\n') : testCase.testSteps || 'N/A'}</TableCell>
                                              <TableCell>{testCase.expectedResults || 'N/A'}</TableCell>
                                            </TableRow>
                                          ))}
                                        </TableBody>
                                      </Table>
                                    </TableContainer>
                                  ) : (
                                    generationStatus !== 'error' && generationStatus !== 'generating' && (
                                      <Alert severity="info">
                                        No test cases generated yet. Generated cases will appear here in the existing test-case format.
                                      </Alert>
                                    )
                                  )}
                                </CardContent>
                              </Card>
                            )}
                          </Box>
                        )}
                        {ingestionStatus === 'partial' && (
                          <Alert severity="warning" sx={{ mt: 2 }}>
                            Some stories failed ingestion. Test case generation is unavailable until ingestion succeeds for the selected story.
                          </Alert>
                        )}
                        {ingestionStatus === 'error' && (
                          <Alert severity="error" sx={{ mt: 2 }}>
                            MongoDB ingestion failed. Review the error and retry.
                          </Alert>
                        )}
                      </CardContent>
                    </Card>
                  )}
                </Box>
              )}

              {selectedFile && (
                <Fade in={true}>
                  <Card
                    variant="outlined"
                    sx={{
                      mb: 3,
                      bgcolor: 'rgba(99, 102, 241, 0.04)',
                      borderColor: 'primary.light',
                    }}
                  >
                    <CardContent sx={{ py: 2 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                        <Avatar sx={{ bgcolor: 'primary.main', width: 36, height: 36 }}>
                          <FileIcon sx={{ fontSize: '1rem' }} />
                        </Avatar>
                        <Box sx={{ flexGrow: 1 }}>
                          <Typography variant="subtitle1" fontWeight={600}>
                            {selectedFile.name}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            {(selectedFile.size / 1024).toFixed(1)} KB
                          </Typography>
                        </Box>
                        <Chip label="Selected" color="primary" size="small" />
                      </Box>
                    </CardContent>
                  </Card>
                </Fade>
              )}

              {dataType === 'testcases' && (
                <TextField
                  label="Sheet Name"
                  value={sheetName}
                  onChange={(e) => setSheetName(e.target.value)}
                  variant="outlined"
                  fullWidth
                  sx={{ mb: 3 }}
                  helperText={`Name of the Excel sheet to convert (default: ${currentConfig.defaultSheet})`}
                  error={!sheetName.trim()}
                />
              )}

              <Box sx={{ display: 'flex', gap: 2 }}>
                {dataType === 'testcases' && (
                  <Button
                    variant="contained"
                    onClick={handleUpload}
                    disabled={!selectedFile || uploading || !sheetName.trim()}
                    startIcon={uploading ? <CircularProgress size={20} color="inherit" /> : <TransformIcon />}
                    size="large"
                    sx={{ flexGrow: 1 }}
                  >
                    {uploading ? 'Converting...' : `Convert ${currentConfig.label}`}
                  </Button>
                )}

                <Button
                  variant="outlined"
                  onClick={resetForm}
                  disabled={uploading}
                  startIcon={<RefreshIcon />}
                  size="large"
                >
                  Reset
                </Button>
              </Box>
            </CardContent>
          </Card>
        </Grid>

        {/* Info Panel */}
        <Grid item xs={12} md={4}>
          <Card
            elevation={0}
            sx={{
              height: 'fit-content',
              background: dataType === 'testcases'
                ? 'linear-gradient(135deg, rgba(99,102,241,0.08) 0%, rgba(139,92,246,0.08) 100%)'
                : 'linear-gradient(135deg, rgba(245,158,11,0.08) 0%, rgba(249,115,22,0.08) 100%)',
              border: '1px solid',
              borderColor: dataType === 'testcases' ? 'rgba(99,102,241,0.2)' : 'rgba(245,158,11,0.2)',
            }}
          >
            <CardHeader
              title={dataType === 'testcases'
                ? `Expected ${currentConfig.label} Columns`
                : 'Jira Integration Prerequisites'}
              titleTypographyProps={{ fontWeight: 700, fontSize: '0.9375rem' }}
              avatar={
                <Avatar
                  sx={{
                    bgcolor: dataType === 'testcases' ? 'primary.main' : 'secondary.main',
                    width: 32,
                    height: 32
                  }}
                >
                  <DescriptionIcon sx={{ fontSize: '1rem' }} />
                </Avatar>
              }
            />
            <CardContent sx={{ pt: 0 }}>
              {dataType === 'testcases' ? (
                <>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    Your Excel file should contain these columns:
                  </Typography>
                  <List dense disablePadding>
                    {currentConfig.columns.map((column) => (
                      <ListItem key={column} sx={{ py: 0.25, px: 0 }}>
                        <ListItemIcon sx={{ minWidth: 24 }}>
                          <DotIcon sx={{ fontSize: '0.5rem', color: 'primary.main' }} />
                        </ListItemIcon>
                        <ListItemText
                          primary={column}
                          primaryTypographyProps={{
                            fontSize: '0.8125rem',
                            fontWeight: 500,
                          }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </>
              ) : (
                <>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    Before connecting, make sure the following are available:
                  </Typography>
                  <List dense disablePadding>
                    {[
                      'Jira Cloud site URL',
                      'Atlassian account email',
                      'API token with project access',
                      'Project key',
                      'Permission to read issue stories'
                    ].map((item) => (
                      <ListItem key={item} sx={{ py: 0.25, px: 0 }}>
                        <ListItemIcon sx={{ minWidth: 24 }}>
                          <CheckCircleIcon sx={{ fontSize: '0.85rem', color: 'success.main' }} />
                        </ListItemIcon>
                        <ListItemText
                          primary={item}
                          primaryTypographyProps={{
                            fontSize: '0.8125rem',
                            fontWeight: 500,
                          }}
                        />
                      </ListItem>
                    ))}
                  </List>
                </>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Dialog
        open={ingestionDialogOpen}
        onClose={() => setIngestionDialogOpen(false)}
        maxWidth="sm"
        fullWidth
        aria-labelledby="jira-ingestion-dialog-title"
      >
        <DialogTitle id="jira-ingestion-dialog-title">Confirm MongoDB Ingestion</DialogTitle>
        <DialogContent>
          <Alert severity="warning">
            User stories will be upserted into the configured MongoDB user-stories collection after you confirm.
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Jira project: <strong>{resolvedJiraProject?.name || jiraConfig.projectKey || 'Not configured'}</strong>
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIngestionDialogOpen(false)} variant="outlined">
            Cancel
          </Button>
          <Button
            onClick={handleConfirmIngestion}
            variant="contained"
            color="secondary"
            disabled={ingestionStatus === 'processing'}
          >
            {ingestionStatus === 'processing' ? 'Ingesting...' : 'Confirm'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={generationDialogOpen}
        onClose={() => setGenerationDialogOpen(false)}
        maxWidth="sm"
        fullWidth
        aria-labelledby="jira-test-case-dialog-title"
      >
        <DialogTitle id="jira-test-case-dialog-title">Generate Test Cases</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Choose one successfully ingested Jira story. Test cases will follow the existing format: ID, title, module, priority, type, preconditions, steps, and expected results.
          </Typography>
          <FormControl fullWidth>
            <InputLabel id="jira-story-select-label">Ingested Jira Story</InputLabel>
            <Select
              labelId="jira-story-select-label"
              id="jira-story-select"
              value={generationDialogStoryKey}
              label="Ingested Jira Story"
              onChange={(event) => setGenerationDialogStoryKey(event.target.value)}
              inputProps={{ 'aria-label': 'Select one ingested Jira story' }}
            >
              {jiraPreviewStories.map((story) => (
                <MenuItem key={story.key} value={story.key}>
                  {story.key} — {story.summary}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Alert severity="info" sx={{ mt: 2 }}>
            Generation will use this story as the source and present results in the current test-case table layout.
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGenerationDialogOpen(false)} variant="outlined">
            Cancel
          </Button>
          <Button
            onClick={handleConfirmGenerationStory}
            variant="contained"
            disabled={!generationDialogStoryKey}
          >
            Use This Story
          </Button>
        </DialogActions>
      </Dialog>

      {/* Results Section */}
      {(result || error) && (
        <Fade in={true}>
          <Card elevation={0} sx={{ mt: 3 }}>
            <CardHeader
              title="Conversion Results"
              avatar={
                result
                  ? <Avatar sx={{ bgcolor: 'success.main', width: 32, height: 32 }}><CheckCircleIcon sx={{ fontSize: '1rem' }} /></Avatar>
                  : <Avatar sx={{ bgcolor: 'error.main', width: 32, height: 32 }}><ErrorIcon sx={{ fontSize: '1rem' }} /></Avatar>
              }
              titleTypographyProps={{ fontWeight: 700 }}
            />
            <CardContent>
              {error && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  <strong>Error:</strong> {error}
                </Alert>
              )}

              {result && (
                <Box>
                  <Alert severity="success" sx={{ mb: 3 }}>
                    <strong>Success!</strong> {result.message}
                  </Alert>

                  <Grid container spacing={2}>
                    <Grid item xs={12} sm={6}>
                      <Card variant="outlined">
                        <CardContent>
                          <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                            Output File
                          </Typography>
                          <Typography variant="body1" color="primary" fontWeight={600}>
                            {result.outputFile}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Saved to data folder
                          </Typography>
                        </CardContent>
                      </Card>
                    </Grid>

                    <Grid item xs={12} sm={6}>
                      <Card variant="outlined">
                        <CardContent>
                          <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                            Status
                          </Typography>
                          <Chip label="Completed" color="success" />
                          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                            Ready for embedding creation
                          </Typography>
                        </CardContent>
                      </Card>
                    </Grid>
                  </Grid>

                  {result.output && (
                    <Card variant="outlined" sx={{ mt: 2 }}>
                      <CardContent>
                        <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                          Conversion Log
                        </Typography>
                        <Paper
                          elevation={0}
                          sx={{
                            p: 2,
                            bgcolor: 'background.default',
                            maxHeight: 200,
                            overflow: 'auto',
                            borderRadius: '10px',
                            border: '1px solid',
                            borderColor: 'divider',
                          }}
                        >
                          <Typography
                            variant="body2"
                            component="pre"
                            sx={{
                              whiteSpace: 'pre-wrap',
                              fontFamily: '"JetBrains Mono", monospace',
                              fontSize: '0.75rem',
                              m: 0,
                            }}
                          >
                            {result.output}
                          </Typography>
                        </Paper>
                      </CardContent>
                    </Card>
                  )}
                </Box>
              )}
            </CardContent>
          </Card>
        </Fade>
      )}
    </Box>
  );
}

export default ConvertToJson;