"use client";

import { useState } from "react";
import styles from "./changelog.module.css";

/** A self-contained illustration. Neither the switch nor the tabs start a session. */
export function WorkspacePreview() {
  const [wide, setWide] = useState(false);
  const [logs, setLogs] = useState(false);

  return (
    <figure className={styles.preview} aria-label="Пример рабочей области">
      <figcaption className={styles.previewBar}>
        {wide ? (
          <button type="button" aria-controls="preview-workspace" onClick={() => setWide(false)} aria-label="Вернуть бриф к результату проверки">
            2 из 3
          </button>
        ) : <span>Пример сессии</span>}
        <button type="button" aria-controls="preview-workspace" onClick={() => setWide(!wide)}>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
            {!wide && <path d="M6 3v10" />}
          </svg>
          {wide ? "Вернуть бриф" : "На всю ширину"}
        </button>
      </figcaption>
      <div id="preview-workspace" data-wide={wide} className={styles.workspace}>
        <div className={styles.brief} aria-hidden={wide}>
          <div>
            <span className={styles.label}>Бриф</span>
            <strong>Сайт отдаёт 502</strong>
            <p>После релиза главная страница перестала открываться.</p>
            <span className={styles.verdict}>Выполнено 2 из 3</span>
          </div>
        </div>
        <div className={styles.shell}>
          <div role="group" aria-label="Вывод терминала" className={styles.terminals}>
            <button type="button" aria-pressed={!logs} onClick={() => setLogs(false)}>Терминал 1</button>
            <button type="button" aria-pressed={logs} onClick={() => setLogs(true)}>Терминал 2</button>
          </div>
          <div className={styles.output} aria-live="polite">
            {logs ? (
              <><p><b>$</b> tail -f /var/log/nginx/access.log</p>
                <p>03:51:09  GET /health  <b>200</b></p>
                <p>03:52:11  GET /        <em>502</em></p>
                <p>03:52:13  GET /        <em>502</em></p></>
            ) : (
              <><p><b>$</b> curl -sI http://127.0.0.1/</p>
                <p><em>HTTP/1.1 502 Bad Gateway</em></p>
                <p>Server: nginx</p>
                <p>Content-Type: text/html</p>
                <p><b>$</b> <span className={styles.cursor} aria-hidden="true" /></p></>
            )}
          </div>
        </div>
      </div>
    </figure>
  );
}
