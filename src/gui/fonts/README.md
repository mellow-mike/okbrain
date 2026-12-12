# GUI fonts

The local app serves all six fonts from `/gui/fonts/` in the compiled binary.
The interface uses Inter and JetBrains Mono, with Literata for reading notes.
Static HTML exports can embed the Recursive and Literata families for offline
viewing. [Font registration and embedding](../../core/viz/fonts.ts)

| File | CSS family | Axes | Upstream | License |
|---|---|---|---|---|
| `Inter-Latin.woff2` | Inter | wght 100–900 | [Fontsource variable 5.3.0](https://fontsource.org/fonts/inter/about) | OFL-1.1 |
| `JetBrainsMono-Latin.woff2` | JetBrains Mono | wght 100–800 | [Fontsource variable 5.3.0](https://fontsource.org/fonts/jetbrains-mono/about) | OFL-1.1 |
| `RecursiveSans-VF.woff2` | Recursive Sans | wght 300–800 | Recursive 1.085 (MONO 0, CASL 0) | OFL-1.1 |
| `RecursiveMono-VF.woff2` | Recursive Mono | wght 400–700 | Recursive 1.085 (MONO 1, CASL 0) | OFL-1.1 |
| `Literata-VF.woff2` | Literata | opsz 12–72, wght 400–700 | Literata 3.103 | OFL-1.1 |
| `Literata-Italic-VF.woff2` | Literata, italic | opsz 12–72, wght 400–700 | Literata 3.103 | OFL-1.1 |

Keep [Inter](Inter-OFL.txt), [JetBrains Mono](JetBrainsMono-OFL.txt) and
[Recursive and Literata](OFL.txt) license notices beside the files.
The generated CSS includes the notices for the fonts it serves.
