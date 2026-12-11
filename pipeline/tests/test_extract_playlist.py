"""Comprehensive unit & mocked end-to-end tests for pipeline/extract_playlist.py."""

from __future__ import annotations

import errno
import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from pipeline import extract_playlist
from pipeline.validate_kb import ALLOWED_CATEGORIES, ALLOWED_GOALS


def make_mock_valid_payload() -> dict[str, Any]:
    """Return a valid DATA_CONTRACT.md payload returned by the mocked AI CLI."""
    return {
        "schema_version": "1.0.0",
        "exercises": [
            {
                "exercise_id": "bandha_mula_control",
                "name_de": "Beckenboden-Kontrolle",
                "name_sanskrit": "Mula Bandha",
                "category": "bandha",
                "goals": ["male_stamina", "core_stability"],
                "target_areas": ["Beckenboden", "Zwerchfell"],
                "difficulty": 2,
                "contraindications": [],
                "anatomical_cues": [
                    "Aufrecht sitzen und ruhig ausatmen.",
                    "Beckenboden sanft anspannen und beim Einatmen komplett lösen.",
                ],
                "audio_asset_key": "bandha_mula_control",
            }
        ],
        "progressions": [
            {
                "exercise_id": "bandha_mula_control",
                "week_number": 1,
                "duration_seconds": 180,
                "breath_ratio": "4-0-8",
            }
        ],
        "course_templates": [
            {
                "template_id": "pranayama_anfaenger_w1",
                "week_number": 1,
                "session_focus": "Beckenboden-Wahrnehmung und verlängerte Ausatmung",
                "exercise_ids": ["bandha_mula_control"],
            }
        ],
    }


SAMPLE_VTT = """\ufeffWEBVTT
Kind: captions
Language: de
Align:start Position:0%

NOTE
Dies ist eine VTT-Notiz, die entfernt werden muss.
Noch eine Notiz-Zeile.

STYLE
::cue {
  color: white;
}

REGION
id:r1

1
00:00:01.000 --> 00:00:02.500 align:start position:0%
<v Trainer>Willkommen &amp; hallo</v>

2
00:00:02.500 --> 00:00:04.000
Willkommen &amp; hallo zur Atemübung&nbsp;heute

3
00:00:04.000 --> 00:00:05.500
<00:00:04.100><c>zur Atemübung heute</c>
<00:00:04.800><c>Wir atmen 4 Sekunden ein.</c>

4
00:00:05.500 --> 00:00:07.000
Wir atmen 4 Sekunden ein.
Und 8 Sekunden ruhig aus.
"""


# ---------------------------------------------------------------------------
# VTT Cleaning
# ---------------------------------------------------------------------------


class TestCleanVttContent:
    def test_strips_headers_blocks_timestamps_cues_tags_entities_and_duplicates(
        self,
    ) -> None:
        cleaned = extract_playlist.clean_vtt_content(SAMPLE_VTT)
        lines = cleaned.splitlines()

        assert lines == [
            "Willkommen & hallo zur Atemübung heute",
            "Wir atmen 4 Sekunden ein.",
            "Und 8 Sekunden ruhig aus.",
        ]

    def test_handles_windows_line_endings_and_short_timestamps(self) -> None:
        raw = (
            "WEBVTT\r\n\r\n"
            "00:01,000 --> 00:03,000\r\n"
            "Erste Zeile &quot;Test&quot;\r\n\r\n"
            "00:03,000 --> 00:05,000\r\n"
            "Erste Zeile &quot;Test&quot;\r\n"
            "Zweite Zeile\r\n"
        )
        cleaned = extract_playlist.clean_vtt_content(raw)
        assert cleaned == 'Erste Zeile "Test"\nZweite Zeile'

    def test_returns_empty_string_for_header_only_vtt(self) -> None:
        raw = "WEBVTT\nKind: captions\nLanguage: de\n\n00:00:00.000 --> 00:00:01.000\n<c>   </c>\n"
        assert extract_playlist.clean_vtt_content(raw) == ""


# ---------------------------------------------------------------------------
# Collect Transcripts
# ---------------------------------------------------------------------------


class TestCollectTranscripts:
    def test_deterministic_sorting_and_prefers_exact_de_vtt(
        self, tmp_path: Path
    ) -> None:
        # Both .de-orig.vtt and .de.vtt exist for video 001 -> must prefer .de.vtt
        (tmp_path / "002_zweiter_teil_xyz.de.vtt").write_text(
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nZweites Video Text\n",
            encoding="utf-8",
        )
        (tmp_path / "001_erster_teil_abc.de-orig.vtt").write_text(
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAUTO VERSION NICHT NEHMEN\n",
            encoding="utf-8",
        )
        (tmp_path / "001_erster_teil_abc.de.vtt").write_text(
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSaubere deutsche Untertitel\n",
            encoding="utf-8",
        )

        combined = extract_playlist.collect_transcripts(tmp_path)
        assert "AUTO VERSION NICHT NEHMEN" not in combined
        assert "Saubere deutsche Untertitel" in combined
        assert "Zweites Video Text" in combined
        assert combined.index("001_erster_teil_abc") < combined.index(
            "002_zweiter_teil_xyz"
        )

    def test_truncates_when_exceeding_max_chars(self, tmp_path: Path) -> None:
        (tmp_path / "001_long.de.vtt").write_text(
            "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n" + ("Atemübung " * 50),
            encoding="utf-8",
        )
        combined = extract_playlist.collect_transcripts(tmp_path, max_chars=80)
        assert combined.endswith("\n[... Transkript gekürzt ...]")
        prefix = combined.split("\n[... Transkript gekürzt ...]")[0]
        assert len(prefix) == 80

    def test_raises_on_empty_directory(self, tmp_path: Path) -> None:
        with pytest.raises(FileNotFoundError):
            extract_playlist.collect_transcripts(tmp_path)

    def test_raises_when_all_vtts_are_empty_after_cleaning(
        self, tmp_path: Path
    ) -> None:
        (tmp_path / "001_empty.de.vtt").write_text(
            "WEBVTT\nKind: captions\n\n00:00:01.000 --> 00:00:02.000\n   \n",
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="keinen verwertbaren Text"):
            extract_playlist.collect_transcripts(tmp_path)

    def test_multi_video_fair_budget_preserves_all_videos_with_head_and_tail(
        self, tmp_path: Path
    ) -> None:
        for idx in range(1, 4):
            body = (
                f"START_V{idx} " + (f"Mittelteil{idx} " * 40) + f"ENDE_V{idx}"
            )
            (tmp_path / f"00{idx}_woche_{idx}.de.vtt").write_text(
                f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n{body}\n",
                encoding="utf-8",
            )

        max_chars = 360
        combined = extract_playlist.collect_transcripts(tmp_path, max_chars=max_chars)

        assert len(combined) <= max_chars
        assert "\n[... Transkript gekürzt ...]" not in combined
        for idx in range(1, 4):
            assert f"=== Video: 00{idx}_woche_{idx} ===" in combined
            assert f"START_V{idx}" in combined
            assert f"ENDE_V{idx}" in combined
        assert combined.count("\n[... gekürzt ...]\n") == 3

    def test_multi_video_redistributes_unused_budget_from_short_videos(
        self, tmp_path: Path
    ) -> None:
        # Video 1 is very short, video 2 is medium (fits after redistribution), video 3 is very long.
        short_body = "Kurzes Intro Video 1."
        medium_body = "Mittleres Video 2 " + ("Text " * 12) + "MED_END"
        long_body = "LANG_START " + ("Wiederholung " * 80) + "LANG_END"

        (tmp_path / "001_short.de.vtt").write_text(
            f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n{short_body}\n",
            encoding="utf-8",
        )
        (tmp_path / "002_medium.de.vtt").write_text(
            f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n{medium_body}\n",
            encoding="utf-8",
        )
        (tmp_path / "003_long.de.vtt").write_text(
            f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n{long_body}\n",
            encoding="utf-8",
        )

        # Fair initial share for 3 videos is ~108 chars.
        # Video 1 (~46 chars) fits immediately -> remaining budget (~278) / 2 = 139 chars.
        # Video 2 (~112 chars) now also fits completely -> Video 3 gets ~166 chars (> 108)!
        max_chars = 330
        combined = extract_playlist.collect_transcripts(tmp_path, max_chars=max_chars)

        assert len(combined) <= max_chars
        assert short_body in combined
        assert medium_body in combined
        assert "LANG_START" in combined
        assert "LANG_END" in combined
        # Only the long video should be trimmed
        assert combined.count("\n[... gekürzt ...]\n") == 1

    def test_multi_video_small_cap_slices_without_marker(
        self, tmp_path: Path
    ) -> None:
        for idx in (1, 2):
            (tmp_path / f"00{idx}_vid.de.vtt").write_text(
                f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n" + (f"V{idx} " * 40) + "\n",
                encoding="utf-8",
            )

        # cap per video = (80 - 2) // 2 = 39 <= len("\n[... gekürzt ...]\n") + 40 (59)
        combined = extract_playlist.collect_transcripts(tmp_path, max_chars=80)

        assert len(combined) <= 80
        assert "\n[... gekürzt ...]\n" not in combined
        assert "=== Video: 001_vid ===" in combined
        assert "=== Video: 002_vid ===" in combined

    def test_max_chars_zero_disables_truncation(self, tmp_path: Path) -> None:
        for idx in (1, 2):
            (tmp_path / f"00{idx}_vid.de.vtt").write_text(
                f"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n" + ("Atmung " * 50) + "\n",
                encoding="utf-8",
            )
        combined = extract_playlist.collect_transcripts(tmp_path, max_chars=0)
        assert "[... gekürzt ...]" not in combined
        assert "[... Transkript gekürzt ...]" not in combined
        assert combined.count("Atmung") == 100


# ---------------------------------------------------------------------------
# Invoke LLM CLI (stdin, {prompt}, {prompt_file}, OSError handling)
# ---------------------------------------------------------------------------


class TestInvokeLlmCli:
    def test_stdin_mode_when_no_placeholder(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        captured: dict[str, Any] = {}

        def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            captured["cmd"] = cmd
            captured["input"] = kwargs.get("input")
            return subprocess.CompletedProcess(cmd, 0, stdout='{"ok": true}', stderr="")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_run)

        out = extract_playlist.invoke_llm_cli("Hallo Prompt", cli_cmd="claude -p")
        assert out == '{"ok": true}'
        assert captured["cmd"] == ["claude", "-p"]
        assert captured["input"] == "Hallo Prompt"

    @pytest.mark.parametrize(
        ("cli_cmd", "expected_cmd"),
        [
            ("agy -p {prompt}", ["agy", "-p", "Übung: Wechselatmung"]),
            ("tool --prompt={prompt}", ["tool", "--prompt=Übung: Wechselatmung"]),
        ],
    )
    def test_prompt_placeholder_injects_argument_and_passes_no_stdin(
        self,
        monkeypatch: pytest.MonkeyPatch,
        cli_cmd: str,
        expected_cmd: list[str],
    ) -> None:
        captured: dict[str, Any] = {}

        def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            captured["cmd"] = cmd
            captured["input"] = kwargs.get("input")
            return subprocess.CompletedProcess(cmd, 0, stdout="{}", stderr="")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_run)

        out = extract_playlist.invoke_llm_cli("Übung: Wechselatmung", cli_cmd=cli_cmd)
        assert out == "{}"
        assert captured["cmd"] == expected_cmd
        assert captured["input"] is None

    @pytest.mark.parametrize(
        "cli_cmd",
        ["local-llm --file {prompt_file}", "local-llm --input={prompt_file}"],
    )
    def test_prompt_file_placeholder_writes_utf8_temp_file_and_cleans_up(
        self, monkeypatch: pytest.MonkeyPatch, cli_cmd: str
    ) -> None:
        seen_path: Path | None = None
        seen_content: str | None = None
        seen_stdin: Any = "UNSET"

        def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            nonlocal seen_path, seen_content, seen_stdin
            seen_stdin = kwargs.get("input")
            raw_arg = cmd[-1]
            file_str = raw_arg.split("=", 1)[1] if "=" in raw_arg else raw_arg
            seen_path = Path(file_str)
            assert seen_path.is_file()
            seen_content = seen_path.read_text(encoding="utf-8")
            return subprocess.CompletedProcess(cmd, 0, stdout='{"ok": 1}', stderr="")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_run)

        prompt_text = "Extrahiere Übungen mit ÄÖÜß und 4-8-8 Takt."
        out = extract_playlist.invoke_llm_cli(prompt_text, cli_cmd=cli_cmd)

        assert out == '{"ok": 1}'
        assert seen_stdin is None
        assert seen_content == prompt_text
        assert seen_path is not None
        # Temporary directory and prompt file must be cleaned up after CLI finishes
        assert not seen_path.exists()
        assert not seen_path.parent.exists()

    def test_prompt_file_takes_precedence_over_prompt_arg(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        captured: dict[str, Any] = {}

        def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            captured["cmd"] = cmd
            captured["input"] = kwargs.get("input")
            assert Path(cmd[2]).is_file()
            return subprocess.CompletedProcess(cmd, 0, stdout="{}", stderr="")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_run)

        extract_playlist.invoke_llm_cli(
            "Testprompt", cli_cmd="tool --file {prompt_file} --unused {prompt}"
        )
        assert captured["input"] is None
        assert captured["cmd"][2].endswith("prompt.txt")
        # {prompt} was not substituted because {prompt_file} branch took precedence
        assert captured["cmd"][4] == "{prompt}"

    def test_oserror_e2big_raises_helpful_runtime_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
            raise OSError(errno.E2BIG, "Argument list too long")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_run)

        with pytest.raises(RuntimeError) as exc_info:
            extract_playlist.invoke_llm_cli("X" * 1000, cli_cmd="agy -p {prompt}")

        msg = str(exc_info.value)
        assert "konnte nicht gestartet werden" in msg
        assert "--max-chars" in msg
        assert "{prompt_file}" in msg

    def test_empty_cli_cmd_raises_value_error(self) -> None:
        with pytest.raises(ValueError, match="nicht leer"):
            extract_playlist.invoke_llm_cli("Hallo", cli_cmd="   ")


# ---------------------------------------------------------------------------
# Prompt Builder
# ---------------------------------------------------------------------------


class TestBuildExtractionPrompt:
    def test_prompt_contains_all_enums_sections_and_esoteric_ban(self) -> None:
        prompt = extract_playlist.build_extraction_prompt(
            "pranayama_anfaenger", "=== Video: 001 ===\nAtme 4 Sekunden ein."
        )

        for cat in ALLOWED_CATEGORIES:
            assert f'"{cat}"' in prompt
        for goal in ALLOWED_GOALS:
            assert f'"{goal}"' in prompt

        assert '"bandha"' in prompt
        assert '"male_stamina"' in prompt
        assert '"progressions"' in prompt
        assert '"course_templates"' in prompt
        assert '"schema_version": "1.0.0"' in prompt
        assert "KEINE Esoterik" in prompt
        assert "Chakren" in prompt
        assert "Prana" in prompt
        assert "Energiekanäle" in prompt
        assert "Mantras" in prompt
        assert "Kundalini" in prompt
        assert "pranayama_anfaenger" in prompt
        assert "Atme 4 Sekunden ein." in prompt

    def test_prompt_normalizes_hyphenated_set_name_to_snake_case_template_id(
        self,
    ) -> None:
        prompt = extract_playlist.build_extraction_prompt(
            "Office-Yoga", "=== Video: 001 ===\nSchultern kreisen."
        )
        assert '"template_id": "office_yoga_w1"' in prompt


# ---------------------------------------------------------------------------
# LLM JSON Extraction
# ---------------------------------------------------------------------------


class TestExtractJsonFromLlmOutput:
    def test_parses_raw_json_object(self) -> None:
        payload = {"schema_version": "1.0.0", "exercises": []}
        assert (
            extract_playlist.extract_json_from_llm_output(json.dumps(payload))
            == payload
        )

    def test_parses_markdown_json_fence(self) -> None:
        payload = {"schema_version": "1.0.0", "exercises": [{"exercise_id": "a"}]}
        raw = f"Hier ist das Ergebnis:\n```json\n{json.dumps(payload, indent=2)}\n```\nFertig."
        assert extract_playlist.extract_json_from_llm_output(raw) == payload

    def test_parses_json_with_surrounding_text_without_fence(self) -> None:
        payload = {"schema_version": "1.0.0", "ok": True}
        raw = f"Antwort:\n{json.dumps(payload)}\nEnde der Ausgabe."
        assert extract_playlist.extract_json_from_llm_output(raw) == payload

    @pytest.mark.parametrize("bad_output", ["", "   \n  ", "Kein JSON hier.", "{kaputt"])
    def test_rejects_empty_or_invalid_output(self, bad_output: str) -> None:
        with pytest.raises(ValueError):
            extract_playlist.extract_json_from_llm_output(bad_output)

    def test_rejects_json_array_instead_of_object(self) -> None:
        with pytest.raises(ValueError, match="kein JSON-Objekt"):
            extract_playlist.extract_json_from_llm_output('[{"exercise_id": "a"}]')


# ---------------------------------------------------------------------------
# Set Name Validation
# ---------------------------------------------------------------------------


class TestValidateSetName:
    @pytest.mark.parametrize(
        "valid_name",
        ["pranayama_anfaenger", "hatha_anfaenger_10w", "office-yoga", "Set1"],
    )
    def test_valid_set_names(self, valid_name: str) -> None:
        assert extract_playlist.validate_set_name(valid_name) == valid_name

    @pytest.mark.parametrize(
        "bad_name",
        [
            "",
            "../evil",
            "..\\evil",
            "/etc/passwd",
            "nested/name",
            "name.json",
            "-leading",
            "_leading",
            "mit leerzeichen",
        ],
    )
    def test_rejects_path_traversal_and_invalid_names(self, bad_name: str) -> None:
        with pytest.raises(ValueError):
            extract_playlist.validate_set_name(bad_name)


# ---------------------------------------------------------------------------
# End-to-End Flow with Mocked subprocess.run (NO real network or LLM calls)
# ---------------------------------------------------------------------------


class TestEndToEndMocked:
    def test_full_pipeline_happy_path(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        recorded_calls: list[dict[str, Any]] = []
        mock_payload = make_mock_valid_payload()

        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            recorded_calls.append({"cmd": cmd, "kwargs": kwargs})
            if "yt_dlp" in cmd:
                # Extract temp directory from --output template and write a mock .vtt file
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_beckenboden_abc.de.vtt").write_text(
                    SAMPLE_VTT, encoding="utf-8"
                )
                return subprocess.CompletedProcess(
                    args=cmd, returncode=0, stdout="", stderr=""
                )

            # AI CLI invocation
            assert "Willkommen & hallo zur Atemübung heute" in kwargs["input"]
            fenced_json = f"```json\n{json.dumps(mock_payload, ensure_ascii=False)}\n```"
            return subprocess.CompletedProcess(
                args=cmd, returncode=0, stdout=fenced_json, stderr=""
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        out_dir = tmp_path / "sets"
        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK_123",
                "pranayama_anfaenger",
                "--output-dir",
                str(out_dir),
                "--cli-cmd",
                "claude -p",
            ]
        )

        assert rc == 0
        saved_file = out_dir / "pranayama_anfaenger.json"
        assert saved_file.is_file()
        assert json.loads(saved_file.read_text(encoding="utf-8")) == mock_payload

        # Verify yt-dlp and AI CLI invocation details
        assert len(recorded_calls) == 2
        yt_cmd = recorded_calls[0]["cmd"]
        assert "--skip-download" in yt_cmd
        assert "--write-subs" in yt_cmd
        assert "--write-auto-subs" in yt_cmd
        assert "--sub-format" in yt_cmd
        assert "vtt" in yt_cmd
        assert "https://www.youtube.com/playlist?list=PL_MOCK_123" in yt_cmd

        cli_cmd = recorded_calls[1]["cmd"]
        assert cli_cmd == ["claude", "-p"]

    def test_yt_dlp_failure_without_vtt_returns_exit_code_1(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(
                args=cmd, returncode=1, stdout="", stderr="ERROR: Playlist unavailable"
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_BROKEN",
                "broken_set",
                "--output-dir",
                str(tmp_path / "sets"),
            ]
        )

        assert rc == 1
        err_out = capsys.readouterr().err
        assert "yt-dlp" in err_out
        assert "Playlist unavailable" in err_out
        assert not (tmp_path / "sets" / "broken_set.json").exists()

    def test_yt_dlp_partial_playlist_error_with_vtt_succeeds(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        mock_payload = make_mock_valid_payload()

        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            if "yt_dlp" in cmd:
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_ok.de.vtt").write_text(SAMPLE_VTT, encoding="utf-8")
                return subprocess.CompletedProcess(
                    cmd, 1, stdout="", stderr="ERROR: One video unavailable"
                )
            return subprocess.CompletedProcess(
                cmd, 0, stdout=json.dumps(mock_payload), stderr=""
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        out_dir = tmp_path / "sets"
        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_PARTIAL",
                "partial_ok",
                "--output-dir",
                str(out_dir),
            ]
        )
        assert rc == 0
        assert (out_dir / "partial_ok.json").is_file()

    def test_llm_cli_nonzero_exit_returns_exit_code_1(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            if "yt_dlp" in cmd:
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_vid.de.vtt").write_text(SAMPLE_VTT, encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, "", "")
            return subprocess.CompletedProcess(
                cmd, 2, stdout="", stderr="CLI authentication required"
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK",
                "cli_error_set",
                "--output-dir",
                str(tmp_path / "sets"),
            ]
        )

        assert rc == 1
        err_out = capsys.readouterr().err
        assert "Exit-Code 2" in err_out
        assert "CLI authentication required" in err_out

    def test_missing_llm_cli_binary_returns_exit_code_1(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            if "yt_dlp" in cmd:
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_ok.de.vtt").write_text(SAMPLE_VTT, encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise FileNotFoundError("not found")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK",
                "no_cli_set",
                "--output-dir",
                str(tmp_path / "sets"),
                "--cli-cmd",
                "nonexistent-cli -p",
            ]
        )
        assert rc == 1
        assert "nicht gefunden" in capsys.readouterr().err

    def test_llm_output_with_esoteric_or_schema_errors_returns_exit_code_1(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        bad_payload = make_mock_valid_payload()
        bad_payload["exercises"][0]["anatomical_cues"].append(
            "Öffne alle Chakren und spüre das Prana."
        )
        bad_payload["exercises"][0]["difficulty"] = 99

        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            if "yt_dlp" in cmd:
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_vid.de.vtt").write_text(SAMPLE_VTT, encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, "", "")
            return subprocess.CompletedProcess(
                cmd, 0, stdout=json.dumps(bad_payload), stderr=""
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        out_dir = tmp_path / "sets"
        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK",
                "esoteric_set",
                "--output-dir",
                str(out_dir),
            ]
        )

        assert rc == 1
        # File is saved for inspection, but validation fails loudly
        assert (out_dir / "esoteric_set.json").is_file()
        err_out = capsys.readouterr().err
        assert "Esoterik-Begriff" in err_out
        assert "difficulty" in err_out

    def test_invalid_set_name_aborts_before_invoking_subprocesses(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def should_not_be_called(*args: Any, **kwargs: Any) -> Any:
            raise AssertionError(
                "subprocess.run darf bei ungültigem set_name nicht laufen"
            )

        monkeypatch.setattr(extract_playlist.subprocess, "run", should_not_be_called)

        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK",
                "../evil_traversal",
                "--output-dir",
                str(tmp_path / "sets"),
            ]
        )
        assert rc == 1

    def test_oserror_from_llm_cli_returns_exit_code_1_with_hint(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        def fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[str]:
            if "yt_dlp" in cmd:
                out_idx = cmd.index("--output") + 1
                temp_dir = Path(cmd[out_idx]).parent
                (temp_dir / "001_ok.de.vtt").write_text(SAMPLE_VTT, encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, "", "")
            raise OSError(errno.E2BIG, "Argument list too long")

        monkeypatch.setattr(extract_playlist.subprocess, "run", fake_subprocess_run)

        rc = extract_playlist.main(
            [
                "https://www.youtube.com/playlist?list=PL_MOCK",
                "oserror_set",
                "--output-dir",
                str(tmp_path / "sets"),
                "--cli-cmd",
                "agy -p {prompt}",
            ]
        )
        assert rc == 1
        err_out = capsys.readouterr().err
        assert "--max-chars" in err_out
        assert "{prompt_file}" in err_out
