# ChurnIQ model card

## Target and inputs

The target is cancellation within 30 days after an observation date for an account active at that date. The six predictors are tenure, days since activity, active days, support tickets, failed payments and the annual-plan flag. Identifiers and revenue never enter training. Revenue is used after scoring to estimate exposure.

The simulator samples correlated engagement and billing signals. It then samples a binary outcome from a probability with nonlinear thresholds and random noise. The training data and evaluation data share this mechanism. Good performance here provides evidence that the software works on the simulator. It provides no estimate of predictive accuracy for any actual business.

## Evaluation protocol

The simulator creates 15 cohorts of 1,000 unique accounts, 31 days apart. Each partition ends early enough for its labels to be available by the first snapshot in the next one.

| Partition | Snapshot dates | Accounts | Purpose |
| --- | --- | ---: | --- |
| Fit | 2024-01-01 to 2024-09-05 | 9,000 | Learn model parameters and feature centers |
| Select | 2024-10-06 to 2024-11-06 | 2,000 | Pick lower uncalibrated log loss |
| Calibrate | 2024-12-07 to 2025-01-07 | 2,000 | Fit a sigmoid to the winning raw scores |
| Test | 2025-02-07 to 2025-03-10 | 2,000 | Estimate final performance once the model is fixed |

The two candidates are a standardized logistic regression and 180 depth-one boosting stages with learning rate 0.09 and at least 50 examples per leaf. Each stump splits on one input, so its contribution can be collected into a feature-specific step function. The calibration slope and offset are folded into the exported parameters.

## Reading a prediction

The engine subtracts the training mean of each feature contribution and adds the removed means to the intercept. The centered contributions and intercept sum exactly to the calibrated log-odds. A positive bar increases log-odds relative to the training reference. It is not a percentage-point change. Contributions can reflect correlated inputs and do not imply causation.

The product marks probabilities below 0.30 as low risk, 0.30 to below 0.60 as medium and 0.60 or higher as high. These cutoffs are display defaults. Choose an operational threshold on a separate validation set using contact capacity, intervention cost and measured benefit.

Expected monthly loss is the sum of predicted probabilities times monthly recurring revenue. This assumes a complete loss of one month's recurring revenue on cancellation. It excludes partial downgrades, delayed renewals and recovery. Annual accounts use monthly-equivalent revenue. To estimate the incremental value of contacting an account, run a controlled intervention study.

## Where the model can fail

- Calibration varies by band. In the 30–40% bin, the mean prediction was 33.7% while observed churn was 42.1% across only 76 test accounts. See the per-bin counts in the model report.
- A shift in pricing, billing rules, seasonality or user behavior can change outcomes without changing feature means. The dashboard's standardized mean shift is a screening statistic only.
- The weekly dashboard contains independent synthetic snapshots. Its trend shows changes in mean predicted risk, not actual cancellations or improvement in a tracked cohort.
- For real data, evaluate by segment and date, audit label availability and check whether missing usage logs masquerade as inactivity. Review calibration, lift and Brier score as delayed labels arrive. Validate recommendations with a retention specialist.
- The example follow-ups are written for the demo model. A retrained model may associate the same feature with a different pattern. The private API returns numerical effects, leaving decisions to the operator.
