# SP and DP games

The [comparison](ladder-results.csv) covers 109 complete days from July 1 through December 9, 2026. Each day has 10 markets × Open and Close. Madhur and Supreme have no tickets or scoring rows. The app's fitted history pool stays intact. V2 uses prior chart rows for Open and the declared Open panel for Close. Model fitting may overlap these dates. Treat the results as a historical replay, with no guarantee of future returns.

## Reading the results

- Coverage is the percentage of all eligible shows that match a panel. Pass is the percentage among shows actually played. A hit resets the amount even when it fails to recover earlier losses.
- The cap applies per show. Each day starts fresh. After every one or two consecutive misses the whole ticket doubles. If the next ticket would exceed the cap, play stops for that day. A base above half the cap cannot double even once.
- The simulation skips overlapping shows whose entry deadline arrives before or at the prior scheduled result. Actual late results may skip more shows. Missing panels never count as losses.
- Gross payouts are SP 150× and DP 300×. Net, worst day and positive days assume 10% commission credited on all turnover. Net0 and net8 give alternate totals at 0% and 8%. Stops count days when the next stake exceeded the cap.
- At ₹1,200 with two misses per increase, 30+30+30 matched 748 of 1,485 played shows. It finished ahead on 65 of 109 days. Its worst day was −₹4,020. Removing commission reduces simulated net from ₹1,16,550 to ₹11,250 on ₹10,53,000 turnover.

## Tickets

SP uses the V2 full panel order. DP uses the specialist 20 first and fills from the full order without duplicates. All stakes are multiples of ₹5. When a filter leaves too few picks, skip that show.

| Game | Base | Stakes per panel |
| --- | ---: | --- |
| 30+30+30 | ₹600 | First 30 SP ₹10, next 30 SP ₹5, first 30 DP ₹5 |
| 30sp30dp | ₹300 | 30 SP and 30 DP ₹5 each |
| 20sp20dp | ₹300 | 20 SP ₹10 and 20 DP ₹5 |
| 40sp20dp | ₹500 | 40 SP ₹10 and 20 DP ₹5 |
| sp22 | ₹220 | First 22 SP ₹10 |
| present2 | ₹300 | 15 SP ₹15 and 15 DP ₹5 containing either expected digit |
| A, B, C, D | ₹700, ₹825, ₹420, ₹1,325 | Archive section 24, micro versions where available. D exceeds both tested caps. |
| Other filters | ₹250 | 20 SP ₹10 and 10 DP ₹5 |

For avoid, include and both, the suffix 5, 6 or 7 limits panel sums modulo ten to the top houses. Avoid removes either cut digit. Include requires at least one common digit. Both combines them. Family6 requires the sum digit or its partner five apart. Present4 adds two frequent digits from the first 40 panels to the app's expected pair. Common4cut6 also limits sums to six houses and excludes the cut pair.

## Local WhatsApp worker

Run from the repository in PowerShell on Windows with Node 24 and Chrome. Dependencies are installed separately under LocalAppData on this PC. To set up another PC, run the following first.

~~~powershell
$env:PUPPETEER_SKIP_DOWNLOAD='true'
npm install --prefix "$env:LOCALAPPDATA/dbboss-game-bot" whatsapp-web.js@1.34.8 qrcode-terminal@0.12.0
~~~

Preview prints tickets locally during eligible windows. The arguments are game, maximum per show and misses per increase. Use Ctrl+C to stop.

~~~powershell
node scripts/game-whatsapp.cjs preview 20sp20dp 1200 1
~~~

To connect, run the groups command, scan the QR in WhatsApp Linked Devices and identify the intended group ID. Only send mode posts messages. Replace the placeholder with the exact group ID.

~~~powershell
node scripts/game-whatsapp.cjs groups
node scripts/game-whatsapp.cjs send 20sp20dp 1200 1 'GROUP_ID'
~~~

Keep one worker running with the PC awake and online. The worker looks for verified forecasts 10–15 minutes before a show. It waits for the dated chart result before another post. Session and pending state stay under LocalAppData/dbboss-game-bot. If delivery is uncertain, the worker stops. Check the group before changing local state. The [unofficial client](https://github.com/wwebjs/whatsapp-web.js) may stop working or lead to an account block.

## Reproduce

~~~powershell
node scripts/replay-sutta-top5.cjs backtest_reports/2026-12-10-digit-extension-charts.json.gz 2026-07-01 2026-12-09 --games Sridevi 'Time Bazar' 'Milan Day' 'Rajdhani Day' Kalyan 'Sridevi Night' 'Milan Night' 'Rajdhani Night' 'Kalyan Night' 'Main Bazar' > scratch/game-long.txt
node scripts/game-ladder.cjs scratch/game-long.txt 1200 2 10
node --test scripts/test-game-ladder.cjs
~~~
