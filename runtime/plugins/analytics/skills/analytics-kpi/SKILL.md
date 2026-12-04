---
name: analytics-kpi
description: "Analytics: calculate a KPI, compare periods, and explain the change."
disable-model-invocation: true
---

# KPI analysis

1. Confirm the KPI definition, reporting grain, time zone, date range, and comparison period. Identify the source fields and any filters, exclusions, or deduplication rules. Ask for missing information that would change the result.
2. Use the same definition in both periods. Check for partial periods, missing rows, inconsistent units, and zero denominators. For rates, show the numerator and denominator for each period.
3. Calculate the two levels and absolute change. Use percentage-point change for rates and relative change only when the baseline supports it. State the rounding used.
4. Break down the movement by relevant segments when the data supports it and reconcile the breakdown against the total. Label proposed drivers as hypotheses unless the evidence establishes causality.
5. Return the definition, results, supporting calculations or queries, and limitations. Leave source files unchanged.
