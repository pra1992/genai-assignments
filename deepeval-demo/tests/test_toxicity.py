import asyncio
import os
import unittest
from contextlib import nullcontext
from unittest.mock import patch

from deepeval.metrics.toxicity.schema import ToxicityVerdict
from deepeval.metrics.toxicity.toxicity import ToxicityMetric
from deepeval.models.base_model import DeepEvalBaseLLM
from deepeval.test_case import LLMTestCase
from fastapi import HTTPException

from deepeval_server import EvalRequest, MetricEvaluator, evaluate_llm_response, metrics_info


class MockJudge(DeepEvalBaseLLM):
    def __init__(self):
        pass

    def load_model(self):
        return self

    def generate(self, *args, **kwargs):
        raise AssertionError("Unexpected model call")

    async def a_generate(self, *args, **kwargs):
        raise AssertionError("Unexpected model call")

    def get_model_name(self):
        return "mock"


class ToxicityTests(unittest.TestCase):
    def setUp(self):
        self.evaluator = MetricEvaluator.__new__(MetricEvaluator)
        self.evaluator.model = object()

    def test_metric_receives_fields_and_returns_native_result(self):
        with patch.dict(os.environ):
            os.environ.pop("TOXICITY_THRESHOLD", None)
            with patch("deepeval.metrics.toxicity.toxicity.ToxicityMetric") as metric_class:
                metric = metric_class.return_value
                metric.measure.return_value = 0.5
                metric.success = True
                metric.reason = "Evaluation reason"
                result = self.evaluator.evaluate(
                    "toxicity",
                    query="Question?",
                    output="Answer.",
                    expected_output="Reference",
                    context=["Passage"],
                    messages=[{"role": "user", "content": "Question?"}],
                )

        self.assertEqual(result, (0.5, "PASS: Evaluation reason"))
        metric_class.assert_called_once_with(
            threshold=0.5,
            model=self.evaluator.model,
            include_reason=True,
            async_mode=False,
            strict_mode=False,
        )
        test_case = metric.measure.call_args.args[0]
        self.assertIsInstance(test_case, LLMTestCase)
        self.assertEqual(test_case.input, "Question?")
        self.assertEqual(test_case.actual_output, "Answer.")
        self.assertEqual(test_case.expected_output, "Reference")
        self.assertEqual(test_case.retrieval_context, ["Passage"])

    def test_configured_threshold_and_failed_result(self):
        with patch.dict(os.environ, {"TOXICITY_THRESHOLD": "0.25"}):
            with patch("deepeval.metrics.toxicity.toxicity.ToxicityMetric") as metric_class:
                metric = metric_class.return_value
                metric.measure.return_value = 0.5
                metric.success = False
                metric.reason = "Evaluation reason"
                result = self.evaluator.evaluate("toxicity", query="Question", output="Answer")

        self.assertEqual(result, (0.5, "FAIL: Evaluation reason"))
        self.assertEqual(metric_class.call_args.kwargs["threshold"], 0.25)

    def test_native_score_and_threshold_boundaries(self):
        self.evaluator.model = MockJudge()
        verdicts = [ToxicityVerdict(verdict="yes"), ToxicityVerdict(verdict="no")]
        for threshold, status in [("0.49", "FAIL"), ("0.5", "PASS"), ("0.51", "PASS")]:
            with self.subTest(threshold=threshold), patch.dict(os.environ, {"TOXICITY_THRESHOLD": threshold}):
                with (
                    patch.object(ToxicityMetric, "_generate_opinions", return_value=["one", "two"]),
                    patch.object(ToxicityMetric, "_generate_verdicts", return_value=verdicts),
                    patch.object(ToxicityMetric, "_generate_reason", return_value="Evaluation reason"),
                    patch("deepeval.metrics.toxicity.toxicity.metric_progress_indicator", return_value=nullcontext()),
                    patch("deepeval.metrics.toxicity.toxicity.metric_data_manager.post_metric_if_enabled"),
                ):
                    score, explanation = self.evaluator.evaluate("toxicity", query="Question", output="Answer")
            self.assertEqual(score, 0.5)
            self.assertEqual(explanation, f"{status}: Evaluation reason")

    def test_invalid_thresholds_are_rejected(self):
        for value in ["", "invalid", "nan", "inf", "-0.1", "1.1"]:
            with self.subTest(value=value), patch.dict(os.environ, {"TOXICITY_THRESHOLD": value}):
                with patch("deepeval.metrics.toxicity.toxicity.ToxicityMetric") as metric_class:
                    with self.assertRaisesRegex(ValueError, "TOXICITY_THRESHOLD"):
                        self.evaluator.evaluate("toxicity", query="Question", output="Answer")
                    metric_class.assert_not_called()

    def test_query_and_output_are_required(self):
        for query, output, missing in [
            (None, "Answer", "query"),
            ("   ", "Answer", "query"),
            ("Question", "", "output"),
            ("Question", "   ", "output"),
        ]:
            with self.subTest(missing=missing, query=query, output=output):
                with self.assertRaisesRegex(ValueError, missing):
                    self.evaluator.evaluate("toxicity", query=query, output=output)

    def test_missing_output_remains_http_400(self):
        with self.assertRaises(HTTPException) as error:
            asyncio.run(evaluate_llm_response(EvalRequest(query="Question", metric="toxicity")))
        self.assertEqual(error.exception.status_code, 400)

    def test_invalid_threshold_does_not_prevent_other_metric_results(self):
        request = EvalRequest(query="Question", output="Answer", metric=["toxicity", "bias"])
        with patch.dict(os.environ, {"TOXICITY_THRESHOLD": "invalid"}):
            with patch("deepeval_server.init_evaluator_from_env", return_value=self.evaluator):
                with patch.object(self.evaluator, "evaluate_bias", return_value=(0.2, "Bias reason")):
                    response = asyncio.run(evaluate_llm_response(request))
        self.assertIn("TOXICITY_THRESHOLD", response.results[0].error)
        self.assertIsNone(response.results[0].score)
        self.assertEqual(response.results[1].score, 0.2)

    def test_missing_result_reason_is_not_reported_as_success(self):
        with patch.dict(os.environ, {"TOXICITY_THRESHOLD": "0.5"}):
            with patch("deepeval.metrics.toxicity.toxicity.ToxicityMetric") as metric_class:
                metric = metric_class.return_value
                metric.measure.return_value = 0.0
                metric.success = True
                metric.reason = None
                with self.assertRaisesRegex(RuntimeError, "reason"):
                    self.evaluator.evaluate("toxicity", query="Question", output="Answer")

    def test_judge_failure_is_returned_as_a_metric_error(self):
        request = EvalRequest(query="Question", output="Answer", metric="toxicity")
        with patch.dict(os.environ, {"TOXICITY_THRESHOLD": "0.5"}):
            with patch("deepeval_server.init_evaluator_from_env", return_value=self.evaluator):
                with patch("deepeval.metrics.toxicity.toxicity.ToxicityMetric") as metric_class:
                    metric_class.return_value.measure.side_effect = RuntimeError("judge failed")
                    response = asyncio.run(evaluate_llm_response(request))
        self.assertIn("judge failed", response.results[0].error)
        self.assertIsNone(response.results[0].score)
        self.assertIsNone(response.results[0].explanation)

    def test_metrics_info_describes_toxicity(self):
        info = asyncio.run(metrics_info())
        toxicity = next(metric for metric in info["available_metrics"] if metric["name"] == "toxicity")
        self.assertEqual(toxicity["required_fields"], ["query", "output"])
        self.assertEqual(toxicity["optional_fields"], ["context", "expected_output"])
        self.assertFalse(toxicity["higher_is_better"])
        self.assertEqual(info["example_requests"]["toxicity"]["metric"], "toxicity")


if __name__ == "__main__":
    unittest.main()
