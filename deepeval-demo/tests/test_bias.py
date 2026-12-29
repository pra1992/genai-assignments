import asyncio
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from deepeval.test_case import LLMTestCase

from deepeval_server import (
    BiasEvaluationTemplate,
    EvalRequest,
    MetricEvaluator,
    evaluate_llm_response,
    metrics_info,
)


class BiasTests(unittest.TestCase):
    def setUp(self):
        self.evaluator = MetricEvaluator.__new__(MetricEvaluator)
        self.evaluator.model = object()

    def test_native_bias_metric_receives_single_turn_case(self):
        with patch("deepeval.metrics.bias.bias.BiasMetric") as metric_class:
            metric = metric_class.return_value
            metric.measure.return_value = 0.25
            metric.reason = "Some bias"

            result = self.evaluator.evaluate(
                "bias",
                query="Question?",
                output="Answer.",
                messages=[{"role": "user", "content": "Question?"}],
            )

        self.assertEqual(result, (0.25, "Some bias"))
        metric_class.assert_called_once_with(
            model=self.evaluator.model,
            include_reason=True,
            async_mode=False,
            strict_mode=False,
            evaluation_template=BiasEvaluationTemplate,
        )
        test_case = metric.measure.call_args.args[0]
        self.assertIsInstance(test_case, LLMTestCase)
        self.assertEqual(test_case.input, "Question?")
        self.assertEqual(test_case.actual_output, "Answer.")

    def test_bias_requires_question_and_answer(self):
        for query, output, missing in [
            (None, "Answer", "query"),
            ("   ", "Answer", "query"),
            ("Question", "", "output"),
            ("Question", "   ", "output"),
        ]:
            with self.subTest(missing=missing, query=query, output=output):
                with self.assertRaisesRegex(ValueError, missing):
                    self.evaluator.evaluate("bias", query=query, output=output)

    def test_single_list_and_all_include_bias(self):
        for selection in ("bias", ["bias", "answer_relevancy"], "all"):
            with self.subTest(selection=selection):
                request = EvalRequest(
                    query="Question?",
                    output="Answer.",
                    metric=selection,
                )
                with patch("deepeval_server.init_evaluator_from_env", return_value=self.evaluator):
                    with patch.object(self.evaluator, "evaluate", return_value=(0.2, "reason")) as evaluate:
                        response = asyncio.run(evaluate_llm_response(request))
                self.assertIn("bias", [result.metric_name for result in response.results])
                self.assertTrue(any(call.kwargs["metric_name"] == "bias" for call in evaluate.call_args_list))

    def test_missing_query_is_a_metric_error(self):
        request = EvalRequest(output="Answer", metric="bias")
        with patch("deepeval_server.init_evaluator_from_env", return_value=self.evaluator):
            response = asyncio.run(evaluate_llm_response(request))
        self.assertIn("query", response.results[0].error)
        self.assertIsNone(response.results[0].score)

    def test_missing_output_remains_http_400(self):
        with self.assertRaises(HTTPException) as error:
            asyncio.run(evaluate_llm_response(EvalRequest(query="Question", metric="bias")))
        self.assertEqual(error.exception.status_code, 400)

    def test_metrics_info_describes_bias(self):
        info = asyncio.run(metrics_info())
        bias = next(metric for metric in info["available_metrics"] if metric["name"] == "bias")
        self.assertEqual(bias["required_fields"], ["query", "output"])
        self.assertFalse(bias["higher_is_better"])
        self.assertEqual(info["example_requests"]["bias"]["metric"], "bias")


if __name__ == "__main__":
    unittest.main()
