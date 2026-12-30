# Bill-audit task

A test for software that checks itemised hospital bills: 1,500 synthetic bills
with planted errors, a scorer, and two rule-based baselines.

The bills are made up. No patient data is involved. Every price on them is a
real hospital's listed gross charge from `data/hospital_prices.csv.gz`, and
every planted error is defined by a public rule that this dataset carries.

## Files

| File | Contents |
| --- | --- |
| `bills_dev.jsonl`, `bills_test.jsonl` | 500 and 1,000 bills. One JSON object per bill. |
| `labels_dev.jsonl`, `labels_test.jsonl` | The planted errors for each bill. |
| `summary.json` | Bill, line and error counts for each split. |
| `generate.py` | Writes the four files above from `data/`. Fixed seed, standard library only. |
| `score.py` | Scores a predictions file against a labels file. |
| `baseline.py` | Runs the two baselines and writes `baseline_results.json`. |
| `predictions/` | The baselines' predictions, as examples of the format. |

A bill:

```json
{"bill_id": "test-0003", "hospital_source_id": "hpt_mrf_...", "state": "NE",
 "lines": [{"line": 1, "date": "2026-06-20", "code": "93573", "modifier": "", "units": 1, "charge": 1693.0}],
 "total": 1693.0,
 "text": "... the same bill as plain text, for tools that read a page ..."}
```

Its labels, and the format a prediction must use:

```json
{"bill_id": "test-0003", "errors": [{"line": 4, "type": "duplicate"}]}
```

## Error types

| Type | What is planted | Which line is labelled |
| --- | --- | --- |
| `duplicate` | A line repeated on the same date with no repeat modifier. | The later of the two. |
| `unbundled` | A component code billed beside the code that includes it, under the hospital outpatient NCCI edits. Modifier indicator 0: wrong with or without a modifier. Indicator 1: wrong because no modifier is given. | The component (column 2) line. |
| `units` | More units than the outpatient hospital MUE allows. | That line. |
| `overcharge` | A unit price 1.5 to 4 times the hospital's own listed gross charge. | That line. |

About 35% of bills carry no error. Bills also carry lines that look wrong and
are not: a repeat with modifier 91, 76 or 77; an indicator-1 pair with modifier
59, XU or XS; and units exactly at the MUE.

## Score

    python3 task/score.py task/labels_test.jsonl my_predictions.jsonl

A prediction counts when bill, line and type all match. The scorer prints
precision, recall and F1 for each type and overall, and the share of error-free
bills that were flagged.

## Baselines

Test split, 1,000 bills, 10,276 lines, 1,178 errors. Reproduce with
`python3 task/baseline.py`.

| Baseline | Duplicate F1 | Unbundled F1 | Units F1 | Overcharge F1 | All: P | All: R | All: F1 | Clean bills flagged |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `national` | 100.0 | 100.0 | 100.0 | 20.6 | 50.0 | 88.5 | 63.8 | 41.6% |
| `hospital` | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 | 0.0% |

`national` knows only the national figures in `benchmark.json`: it calls a
charge an overcharge when the unit price is above the national p90 gross
charge. `hospital` compares the charge with that hospital's own listed price.

What the table shows:

- The three structural errors are exact rules, so a rule-based checker that
  reads the structured lines gets all of them. These rows are a correctness
  test, not an open problem.
- A national price range cannot judge one hospital's charge. It misses about
  half the overcharges and flags four in ten clean bills, because hospitals'
  list prices differ by more than the planted errors do.
- `hospital` is an upper bound. It is given the hospital's own price list,
  which is also what the errors were planted against.

The open versions of the task are to work from the `text` field alone, and to
find overcharges without the hospital's own list.

## Limits

- The bills are synthetic. Lines are drawn at random from one hospital's price
  list, so the mix of services is not what a real visit looks like.
- Error rates are set by the generator. They say nothing about how often real
  bills are wrong.
- The NCCI and MUE rules are Medicare's. Other payers may edit differently.
- Test labels are public. There is no held-out set.
