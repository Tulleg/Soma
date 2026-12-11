#!/usr/bin/env python3
"""Phase 0 extraction script: YouTube playlist -> cleaned German VTT -> local AI CLI -> set JSON.

Downloads German ``.vtt`` subtitles of a YouTube playlist using ``yt-dlp`` into a
temporary directory, cleans timestamps/tags/duplicate rolling lines, invokes a local
AI CLI (default: ``claude -p``, configurable via ``--cli-cmd`` or ``YOGA_LLM_CLI``)
to extract structured exercises, progressions, and course templates strictly conforming
to ``DATA_CONTRACT.md``, and saves the result to ``pipeline/sets/<name>.json``.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

try:
    from pipeline.validate_kb import (
        ALLOWED_CATEGORIES,
        ALLOWED_GOALS,
        SCHEMA_VERSION,
        validate_knowledge_base,
    )
except ImportError:
    from validate_kb import (
        ALLOWED_CATEGORIES,
        ALLOWED_GOALS,
        SCHEMA_VERSION,
        validate_knowledge_base,
    )

DEFAULT_CLI_CMD = "claude -p"
DEFAULT_SUB_LANG = "de"
DEFAULT_MAX_CHARS = 250_000

SET_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]*$")
TIMESTAMP_LINE_RE = re.compile(
    r"^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}"
)
CUE_INDEX_RE = re.compile(r"^\d+$")
INLINE_TAG_RE = re.compile(r"<[^>]+>")
HEADER_PREFIXES = ("WEBVTT", "Kind:", "Language:", "Align:", "Position:")
BLOCK_SKIP_PREFIXES = ("NOTE", "STYLE", "REGION")
JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL | re.IGNORECASE)


def validate_set_name(set_name: str) -> str:
    """Validate that set_name is a safe filename stem without path traversal."""
    if not set_name or not SET_NAME_RE.fullmatch(set_name):
        raise ValueError(
            f"Ungültiger Set-Name {set_name!r}. "
            "Erlaubt sind nur Buchstaben, Ziffern, '_' und '-' (z. B. 'pranayama_anfaenger')."
        )
    return set_name


def clean_vtt_content(raw_vtt: str) -> str:
    """Strip VTT headers, timestamps, tags, and YouTube rolling-caption duplicates."""
    text = raw_vtt.replace("\r\n", "\n").replace("\r", "\n")
    # Remove UTF-8 BOM if present
    text = text.lstrip("\ufeff")

    cleaned_lines: list[str] = []
    skip_block = False

    for raw_line in text.split("\n"):
        stripped = raw_line.strip()

        if not stripped:
            skip_block = False
            continue

        if skip_block:
            continue

        if stripped.startswith(BLOCK_SKIP_PREFIXES):
            skip_block = True
            continue

        if stripped.startswith(HEADER_PREFIXES):
            continue

        if TIMESTAMP_LINE_RE.match(stripped):
            continue

        if CUE_INDEX_RE.fullmatch(stripped):
            continue

        # Remove inline VTT tags (e.g. <00:00:01.200>, <c>, </c>, <v Speaker>)
        without_tags = INLINE_TAG_RE.sub("", stripped)
        decoded = html.unescape(without_tags)
        normalized = " ".join(decoded.split()).strip()

        if not normalized:
            continue

        if cleaned_lines:
            prev = cleaned_lines[-1]
            # Exact duplicate of previous line
            if normalized == prev:
                continue
            # Rolling caption expansion: current line extends previous line
            if normalized.startswith(prev):
                cleaned_lines[-1] = normalized
                continue
            # Rolling caption suffix repeat: previous line already ended with current line
            if prev.endswith(normalized):
                continue

        cleaned_lines.append(normalized)

    return "\n".join(cleaned_lines)


def _video_group_key(vtt_path: Path) -> str:
    """Group subtitle files belonging to the same video (e.g. foo.de.vtt, foo.de-orig.vtt)."""
    name = vtt_path.name
    if name.endswith(".vtt"):
        name = name[:-4]
    # Strip trailing language suffix like .de, .de-DE, .de-orig
    return re.sub(r"\.[a-zA-Z]{2}(?:-[a-zA-Z0-9]+)?$", "", name)


def collect_transcripts(vtt_dir: Path, max_chars: int = DEFAULT_MAX_CHARS) -> str:
    """Read, clean, and combine all .vtt files in vtt_dir in deterministic order."""
    vtt_files = sorted(vtt_dir.glob("*.vtt"))
    if not vtt_files:
        raise FileNotFoundError(
            f"Keine .vtt-Untertiteldateien im Verzeichnis gefunden: {vtt_dir}"
        )

    # Prefer exact '.de.vtt' if multiple German variants exist for the same video
    chosen_by_video: dict[str, Path] = {}
    for vtt_file in vtt_files:
        key = _video_group_key(vtt_file)
        if key not in chosen_by_video:
            chosen_by_video[key] = vtt_file
        elif vtt_file.name.endswith(".de.vtt") and not chosen_by_video[key].name.endswith(".de.vtt"):
            chosen_by_video[key] = vtt_file

    sections: list[str] = []
    for key in sorted(chosen_by_video.keys()):
        vtt_path = chosen_by_video[key]
        raw = vtt_path.read_text(encoding="utf-8", errors="replace")
        cleaned = clean_vtt_content(raw)
        if cleaned:
            sections.append(f"=== Video: {key} ===\n{cleaned}")

    combined = "\n\n".join(sections).strip()
    if not combined:
        raise ValueError(
            "Alle gefundenen .vtt-Dateien enthielten nach der Bereinigung keinen verwertbaren Text."
        )

    if max_chars > 0 and len(combined) > max_chars:
        if len(sections) > 1:
            # Distribute budget across all videos so later weeks in a playlist are never dropped.
            separator_overhead = 2 * (len(sections) - 1)
            available = max(0, max_chars - separator_overhead)
            # Iteratively allocate unused budget from shorter videos to longer ones.
            remaining_indices = list(range(len(sections)))
            caps: dict[int, int] = {}
            budget_left = available
            while remaining_indices:
                fair_share = budget_left // len(remaining_indices)
                short_indices = [
                    i for i in remaining_indices if len(sections[i]) <= fair_share
                ]
                if not short_indices:
                    for i in remaining_indices:
                        caps[i] = fair_share
                    break
                for i in short_indices:
                    caps[i] = len(sections[i])
                    budget_left -= len(sections[i])
                remaining_indices = [
                    i for i in remaining_indices if i not in caps
                ]

            trimmed_sections: list[str] = []
            marker = "\n[... gekürzt ...]\n"
            for idx, sec in enumerate(sections):
                cap = caps.get(idx, 0)
                if len(sec) <= cap:
                    trimmed_sections.append(sec)
                elif cap > len(marker) + 40:
                    # Keep head (60%) and tail (40%) of each long video to preserve
                    # both initial technique explanations and final practice/relaxation.
                    usable = cap - len(marker)
                    head_len = int(usable * 0.6)
                    tail_len = usable - head_len
                    trimmed_sections.append(sec[:head_len] + marker + sec[-tail_len:])
                else:
                    trimmed_sections.append(sec[:cap])
            combined = "\n\n".join(trimmed_sections).strip()

        if len(combined) > max_chars:
            combined = combined[:max_chars] + "\n[... Transkript gekürzt ...]"

    return combined


def download_subtitles(
    playlist_url: str,
    temp_dir: Path,
    lang: str = DEFAULT_SUB_LANG,
    yt_dlp_cmd: list[str] | None = None,
) -> list[Path]:
    """Download German .vtt subtitles for a YouTube playlist into temp_dir via yt-dlp."""
    if not playlist_url or not playlist_url.strip():
        raise ValueError("Playlist-URL darf nicht leer sein.")

    base_cmd = yt_dlp_cmd if yt_dlp_cmd is not None else [sys.executable, "-m", "yt_dlp"]
    output_template = str(temp_dir / "%(playlist_index)03d_%(title).80s_%(id)s.%(ext)s")
    cmd = [
        *base_cmd,
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        f"{lang}.*,{lang}",
        "--sub-format",
        "vtt",
        "--ignore-errors",
        "--no-warnings",
        "--output",
        output_template,
        playlist_url,
    ]

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError as exc:
        raise RuntimeError(
            f"yt-dlp Kommando nicht gefunden ({base_cmd[0]}). "
            "Ist das virtuelle Environment (pipeline/.venv) installiert?"
        ) from exc

    vtt_files = sorted(temp_dir.glob("*.vtt"))
    if not vtt_files:
        stderr_msg = (result.stderr or "").strip()
        raise RuntimeError(
            f"yt-dlp konnte keine deutschen .vtt-Untertitel herunterladen "
            f"(Exit-Code {result.returncode}). Details: {stderr_msg or 'keine Ausgabe'}"
        )

    return vtt_files


def build_extraction_prompt(set_name: str, transcript: str) -> str:
    """Build the strict DATA_CONTRACT.md extraction prompt for the local AI CLI."""
    categories_str = ", ".join(f'"{c}"' for c in sorted(ALLOWED_CATEGORIES))
    goals_str = ", ".join(f'"{g}"' for g in sorted(ALLOWED_GOALS))

    return f"""Du bist ein nüchterner, medizinisch-anatomischer Sport- und Atemphysiologie-Redakteur.
Deine Aufgabe: Extrahiere aus den folgenden bereinigten YouTube-Transkripten des Sets "{set_name}" eine strukturierte Wissensdatenbank im EXAKTEN JSON-Format gemäß DATA_CONTRACT.md.

STRENGE REGELN (PFLICHT):
1. Tonalität: Rein anatomisch, atemphysiologisch und pragmatisch auf Deutsch.
   ABSOLUT KEINE Esoterik! Verboten sind u. a.: Chakren, Prana (als Energiebegriff), Energiekanäle, Lebensenergie, Energiefluss, Mantras, Kundalini, Aura, Astral, Erleuchtung, Spirituell, Kosmisch, Drittes Auge, Karma, Meridiane.
2. Erlaubte Werte für "category": {categories_str}
   - Nutze explizit "bandha" für Beckenboden-/Rumpfverschluss-Techniken (z. B. Mula Bandha, Uddiyana Bandha, Reverse Kegels / Beckenboden-Entspannung).
3. Erlaubte Werte für "goals" (nicht-leeres Array): {goals_str}
   - Ordne "male_stamina" sachlich allen Übungen zu, die Beckenboden-Kontrolle, Reverse Kegels, Hüftentspannung oder Sympathikus-Dämpfung / Parasympathikus-Aktivierung trainieren.
4. "difficulty": Ganzzahl 1 (Einsteiger) bis 5 (Fortgeschritten).
5. "breath_ratio" in "progressions": String "<ein>-<halten>-<aus>" oder "<ein>-<halten>-<aus>-<leer>" (z. B. "4-4-8", "4-8-8", "4-16-8", "4-0-8", mit ein > 0 und aus > 0) ODER null (bei reinen Mobilitäts-/Asana-Übungen ohne festen Takt).
6. Alle IDs ("exercise_id", "audio_asset_key", "template_id") müssen gültiges snake_case sein (nur Kleinbuchstaben a-z, Ziffern 0-9 und Unterstriche '_'). Jede "exercise_id" darf nur einmal vorkommen.
7. Referenz-Integrität: Jede "exercise_id" in "progressions" und "course_templates[].exercise_ids" MUSS in "exercises" definiert sein.
8. "contraindications": Sachliche medizinische Gegenanzeigen in snake_case oder klarer Fachsprache (z. B. "bluthochdruck_unbehandelt", "akuter_bandscheibenvorfall"), leeres Array [] falls keine bekannt.
9. "anatomical_cues": Konkrete, präzise Bewegungs- und Atemanweisungen (mind. 2 Einträge pro Übung).
10. Antworte AUSSCHLIESSLICH mit gültigem, reinem JSON (ohne Einleitung, ohne Erklärungen, ohne Markdown-Text außerhalb des JSON).

EXAKTES ZIEL-SCHEMA:
{{
  "schema_version": "{SCHEMA_VERSION}",
  "exercises": [
    {{
      "exercise_id": "pranayama_nadi_shodhana",
      "name_de": "Wechselatmung",
      "name_sanskrit": "Nadi Shodhana",
      "category": "pranayama",
      "goals": ["stress_relief", "sleep", "male_stamina"],
      "target_areas": ["Vagusnerv", "Atemhilfsmuskulatur"],
      "difficulty": 1,
      "contraindications": ["akute_nasennebenhoehlenentzuendung"],
      "anatomical_cues": [
        "Aufrecht sitzen, Schultern entspannt nach hinten unten sinken lassen.",
        "Rechtes Nasenloch sanft mit dem Daumen schließen, langsam links einatmen."
      ],
      "audio_asset_key": "pranayama_nadi_shodhana"
    }}
  ],
  "progressions": [
    {{
      "exercise_id": "pranayama_nadi_shodhana",
      "week_number": 1,
      "duration_seconds": 180,
      "breath_ratio": "4-4-8"
    }}
  ],
  "course_templates": [
    {{
      "template_id": "{set_name.lower().replace('-', '_')}_w1",
      "week_number": 1,
      "session_focus": "Grundlagen Atmung & Mobilisation",
      "exercise_ids": ["pranayama_nadi_shodhana"]
    }}
  ]
}}

BEREINIGTE TRANSKRIPTE:
{transcript}
"""


def extract_json_from_llm_output(raw_output: str) -> dict[str, Any]:
    """Extract and parse a JSON object from raw LLM CLI stdout."""
    stripped = (raw_output or "").strip()
    if not stripped:
        raise ValueError("Die KI-CLI hat eine leere Antwort zurückgegeben.")

    # 1. Direct JSON parse
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return parsed
        raise ValueError("KI-Antwort ist gültiges JSON, aber kein JSON-Objekt (dict).")
    except json.JSONDecodeError:
        pass

    # 2. Markdown code fence ```json { ... } ```
    fence_match = JSON_FENCE_RE.search(stripped)
    if fence_match:
        try:
            parsed = json.loads(fence_match.group(1))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    # 3. Outermost braces fallback
    first_brace = stripped.find("{")
    last_brace = stripped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidate = stripped[first_brace : last_brace + 1]
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            raise ValueError(
                f"Konnte kein gültiges JSON-Objekt aus der KI-Antwort parsen: {exc}"
            ) from exc

    raise ValueError("Kein JSON-Objekt in der Ausgabe der KI-CLI gefunden.")


def invoke_llm_cli(prompt: str, cli_cmd: str = DEFAULT_CLI_CMD) -> str:
    """Invoke the configured local AI CLI, passing the prompt via stdin or placeholders.

    Supported placeholders inside ``cli_cmd``:
    - ``{prompt}``: injects the full prompt string into the CLI argument (useful for ``agy -p {prompt}``).
    - ``{prompt_file}``: writes the prompt to a temporary UTF-8 file and passes its path.
    If neither placeholder is present, the prompt is piped via ``stdin`` (e.g. ``claude -p``).
    """
    cmd_parts = shlex.split(cli_cmd)
    if not cmd_parts:
        raise ValueError("cli_cmd darf nicht leer sein.")

    uses_prompt_file = any("{prompt_file}" in part for part in cmd_parts)
    uses_prompt_arg = any("{prompt}" in part for part in cmd_parts)

    def _run_cmd(resolved_cmd: list[str], stdin_data: str | None) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run(
                resolved_cmd,
                input=stdin_data,
                capture_output=True,
                text=True,
                check=False,
            )
        except FileNotFoundError as exc:
            raise RuntimeError(
                f"Lokale KI-CLI nicht gefunden: '{resolved_cmd[0]}'. "
                "Bitte installiere die CLI oder übergib --cli-cmd."
            ) from exc
        except OSError as exc:
            raise RuntimeError(
                f"KI-CLI ({cli_cmd}) konnte nicht gestartet werden: {exc}. "
                "Bei sehr großen Prompts bitte --max-chars reduzieren oder {prompt_file} nutzen."
            ) from exc

    if uses_prompt_file:
        with tempfile.TemporaryDirectory(prefix="yoga_prompt_") as tmp:
            prompt_path = Path(tmp) / "prompt.txt"
            prompt_path.write_text(prompt, encoding="utf-8")
            resolved = [
                part.replace("{prompt_file}", str(prompt_path)) for part in cmd_parts
            ]
            result = _run_cmd(resolved, stdin_data=None)
    elif uses_prompt_arg:
        resolved = [part.replace("{prompt}", prompt) for part in cmd_parts]
        result = _run_cmd(resolved, stdin_data=None)
    else:
        result = _run_cmd(cmd_parts, stdin_data=prompt)

    if result.returncode != 0:
        stderr_msg = (result.stderr or "").strip()
        raise RuntimeError(
            f"KI-CLI ({cli_cmd}) fehlgeschlagen mit Exit-Code {result.returncode}. "
            f"Details: {stderr_msg or 'keine Ausgabe'}"
        )

    return result.stdout


def extract_playlist(
    playlist_url: str,
    set_name: str,
    output_dir: Path,
    cli_cmd: str = DEFAULT_CLI_CMD,
    lang: str = DEFAULT_SUB_LANG,
    max_chars: int = DEFAULT_MAX_CHARS,
    yt_dlp_cmd: list[str] | None = None,
    validate: bool = True,
) -> tuple[Path, list[str]]:
    """Run full playlist extraction pipeline and save to <output_dir>/<set_name>.json.

    Returns (output_path, validation_errors).
    """
    safe_name = validate_set_name(set_name)

    with tempfile.TemporaryDirectory(prefix=f"yoga_vtt_{safe_name}_") as tmp:
        temp_dir = Path(tmp)
        download_subtitles(
            playlist_url=playlist_url,
            temp_dir=temp_dir,
            lang=lang,
            yt_dlp_cmd=yt_dlp_cmd,
        )
        transcript = collect_transcripts(temp_dir, max_chars=max_chars)

    prompt = build_extraction_prompt(safe_name, transcript)
    raw_llm_output = invoke_llm_cli(prompt=prompt, cli_cmd=cli_cmd)
    data = extract_json_from_llm_output(raw_llm_output)

    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{safe_name}.json"
    output_path.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    validation_errors = validate_knowledge_base(data) if validate else []
    return output_path, validation_errors


def build_parser() -> argparse.ArgumentParser:
    default_cli = os.environ.get("YOGA_LLM_CLI", DEFAULT_CLI_CMD)
    default_output_dir = Path(__file__).resolve().parent / "sets"

    parser = argparse.ArgumentParser(
        description=(
            "Lädt deutsche .vtt-Untertitel einer YouTube-Playlist via yt-dlp, "
            "bereinigt sie und extrahiert ein Set-JSON mittels lokaler KI-CLI."
        )
    )
    parser.add_argument("playlist_url", help="URL der YouTube-Playlist.")
    parser.add_argument(
        "set_name",
        help="Name des Ziel-Sets (z. B. 'pranayama_anfaenger' -> pipeline/sets/pranayama_anfaenger.json).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=default_output_dir,
        help=f"Zielverzeichnis für Set-JSONs (Standard: {default_output_dir}).",
    )
    parser.add_argument(
        "--cli-cmd",
        default=default_cli,
        help=f"Lokales KI-CLI-Kommando (Standard: '{default_cli}', auch per YOGA_LLM_CLI setzbar).",
    )
    parser.add_argument(
        "--lang",
        default=DEFAULT_SUB_LANG,
        help=f"Untertitel-Sprachcode (Standard: '{DEFAULT_SUB_LANG}').",
    )
    parser.add_argument(
        "--max-chars",
        type=int,
        default=DEFAULT_MAX_CHARS,
        help=f"Maximale Zeichenzahl der kombinierten Transkripte (Standard: {DEFAULT_MAX_CHARS}).",
    )
    parser.add_argument(
        "--skip-validation",
        action="store_true",
        help="Überspringt die automatische DATA_CONTRACT-Validierung nach dem Speichern.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        output_path, errors = extract_playlist(
            playlist_url=args.playlist_url,
            set_name=args.set_name,
            output_dir=args.output_dir,
            cli_cmd=args.cli_cmd,
            lang=args.lang,
            max_chars=args.max_chars,
            validate=not args.skip_validation,
        )
    except (ValueError, FileNotFoundError, RuntimeError) as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    if errors:
        print(
            f"[WARN] Gespeichert unter {output_path}, aber {len(errors)} Validierungsfehler gefunden:",
            file=sys.stderr,
        )
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"[OK] Set erfolgreich extrahiert und validiert: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
