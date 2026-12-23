# AI cost estimate (draft)

16 Dec 2026. Live OpenRouter prices, ₹88 = US$1. Every answer is capped at **2,000 output tokens**,
and every task below is costed at that full 2,000 (worst case).

**Use:** small tasks only. Answer a question from the business's data, write a document, read an
image or PDF and answer about it. Not a fully agentic system.

## Models

| Level | Model | US$ per 1M tokens (input / output) |
|---|---|---|
| Economy | GPT-6 Luna or Claude Haiku 5.5 | 0.10 / 0.50 |
| Balanced | GPT-6.1 Terra | 1 / 5 |
| Best | Claude Sonnet 5.5 | 2 / 10 |

## Cost per task

| Task | Input | Output | Total tokens | Economy | Balanced | Best |
|---|---|---|---|---|---|---|
| Question on the business data | 3,000 | 2,000 | 5,000 | ₹0.11 | ₹1.14 | ₹2.29 |
| Write a document | 2,000 | 2,000 | 4,000 | ₹0.11 | ₹1.06 | ₹2.11 |
| Read an image or PDF (3 pages) and answer | 5,500 | 2,000 | 7,500 | ₹0.14 | ₹1.36 | ₹2.73 |
| **Average task** (70% questions, 15% documents, 15% files) | 3,225 | 2,000 | **5,225** | **₹0.12** | **₹1.16** | **₹2.33** |

## Monthly cost per user

25 working days a month.

| Usage | Tasks a day | Tasks a month | Tokens a month | Economy | Balanced | Best |
|---|---|---|---|---|---|---|
| Light | 5 | 125 | 0.65M | ₹15 | ₹145 | ₹291 |
| Normal | 10 | 250 | 1.3M | ₹29 | ₹291 | ₹582 |
| Heavy | 20 | 500 | 2.6M | ₹58 | ₹582 | ₹1,164 |

## With 2M tokens per company a month

2M tokens ÷ 5,225 per task = **382 tasks a month**.
What 2M tokens costs us: **Economy ₹45, Balanced ₹445, Best ₹891.**

| Users in the company | Tasks per user a month | About per working day |
|---|---|---|
| 1 | 382 | 15 |
| 5 | 76 | 3 |
| 10 | 38 | 1–2 |
| 20 | 19 | 1 |

Most answers stop well before 2,000 tokens (today's average answer is about 130 tokens). At an
average answer of 500 tokens, the same 2M tokens give about **536 tasks**.
