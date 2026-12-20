import type { Metadata } from "next";
import Link from "next/link";
import { AppNav } from "@/components/app-nav";
import { SiteFooter } from "@/components/site-footer";
import { getCurrentUser } from "@/lib/auth";
import { WorkspacePreview } from "./workspace-preview";
import styles from "./changelog.module.css";

const description = "Обновления Game of Incidents. Как открыть Grafana, сопоставить события с проверками и вернуться к прошлой попытке.";

export const metadata: Metadata = {
  title: "Что нового",
  description,
  alternates: { canonical: "/changelog" },
  openGraph: { title: "Что нового в Game of Incidents", description, url: "/changelog", type: "website", locale: "ru_RU" },
};

const editions = [
  { id: "2026-12-11", date: "11 декабря 2026" },
  { id: "2026-12-10", date: "10 декабря 2026" },
  { id: "2026-12-09", date: "9 декабря 2026" },
  { id: "2026-11-29", date: "29 ноября 2026" },
] as const;

function DateLink({ edition }: { edition: (typeof editions)[number] }) {
  return (
    <a className={styles.date} href={`#${edition.id}`} aria-label={`Ссылка на выпуск за ${edition.date}`}>
      <time dateTime={edition.id}>{edition.date}</time><span aria-hidden="true">#</span>
    </a>
  );
}

export default async function ChangelogPage() {
  const user = await getCurrentUser();
  return (
    <>
      <a className="skip-link" href="#main-content">К содержанию</a>
      {user ? <AppNav username={user.username} role={user.role} /> : (
        <header className={styles.masthead}>
          <Link href="/" className="flex items-center gap-2 font-semibold text-fg no-underline">
            <span className="brand-mark" aria-hidden="true">!</span>Game of Incidents
          </Link>
          <Link href="/login">Войти</Link>
        </header>
      )}
      <main id="main-content" tabIndex={-1} className={styles.page}>
        <header className={styles.heading}>
          <h1>Что нового</h1>
          <nav aria-label="Выпуски по датам">
            {editions.map((e) => <a key={e.id} href={`#${e.id}`}>{e.date.slice(0, -5)}</a>)}
          </nav>
        </header>
        <article className={styles.edition} id={editions[0].id} aria-labelledby="release-title">
          <DateLink edition={editions[0]} />
          <div className={styles.earlier}>
            <h2 id="release-title">Game of Incidents 1.0</h2>
            <div>
              <p>В сценариях с мониторингом нажми «Открыть Grafana» рядом с терминалом. Сравни графики до и после сбоя, а в Explore найди в логах запрос, который только что отправил.</p>
              <p>У каждой попытки свои метрики и логи. После завершения доступ к Grafana закроется. В разборе останется хронология событий, подсказок и проверок.</p>
              <h3>Одна зона молчит</h3>
              <p>Пользователи не могут получить отчёт, хотя все поды готовы. В новом сценарии Kubernetes нужно найти разрыв связи и вернуть доступ к последней версии отчёта. Для запуска на своём сервере подключи модуль мониторинга с Chaos Mesh.</p>
            </div>
          </div>
        </article>
        <article className={styles.edition} id={editions[1].id} aria-labelledby="latest-title">
          <div className={styles.lead}>
            <div>
              <DateLink edition={editions[1]} />
              <h2 id="latest-title">Больше места для терминала</h2>
              <p>Длинные строки лога проще читать целиком. На компьютере нажми «На всю ширину», чтобы убрать боковые панели. Вкладки остаются открытыми, команды продолжают работать.</p>
              <p>Таймер и итог проверки останутся над терминалом. Нажми на результат, например «2 из 3», чтобы перейти к критериям. Кнопка «Вернуть бриф» восстановит раскладку.</p>
            </div>
            <WorkspacePreview />
          </div>
          <div className={styles.changes}>
            <section>
              <h3>Настрой ширину брифа</h3>
              <p>Потяни разделитель мышью или выбери его клавишей <kbd>Tab</kbd> и используй стрелки. Браузер запомнит ширину для следующей тренировки.</p>
              <p>Двойной щелчок по разделителю или клавиша <kbd>0</kbd> вернут исходный размер.</p>
            </section>
            <section>
              <h3>На телефоне</h3>
              <p>Нажми «Подсказки» над терминалом, чтобы перейти к ним без долгой прокрутки. За переход баллы не снимаются. Стоимость каждой подсказки видна до открытия.</p>
              <p>В истории у каждой попытки теперь своя карточка. В ней сразу видны результат и доступные действия.</p>
            </section>
            <section>
              <h3>Есть полчаса на практику?</h3>
              <p>Выбери в каталоге «21–30 минут» и найди кейсы, которые уже пробовал решить. Можно также оставить только новые или уже решённые сценарии. Колесо учитывает те же фильтры.</p>
              <p>Фильтры появляются, когда есть из чего выбирать. Время на карточке — ориентир. Если стенд уже запущен, в каталоге видно, сколько осталось до его удаления.</p>
              <Link href="/scenarios">Выбрать сценарий <span aria-hidden="true">→</span></Link>
            </section>
            <section>
              <h3>Разбор под рукой</h3>
              <p>В брифе появилась ссылка на последнюю попытку. Можно вспомнить, на чём остановился, прежде чем запускать новый стенд.</p>
              <p>В истории ищи по названию и отбирай попытки по результату. Сводка учитывает все твои тренировки, даже когда открыт фильтр.</p>
              <Link href={user ? "/history" : "/login"}>{user ? "Открыть историю" : "Войти в тренажёр"} <span aria-hidden="true">→</span></Link>
            </section>
          </div>
        </article>
        <article className={styles.edition} id={editions[2].id} aria-labelledby="checks-title">
          <DateLink edition={editions[2]} />
          <div className={styles.earlier}>
            <h2 id="checks-title">Проверка оставляет терминал на месте</h2>
            <div>
              <p>Раньше шесть критериев могли занять половину экрана. Теперь под таймерами виден короткий итог. Нажми «Подробнее», чтобы сверяться со списком во время работы.</p>
              <p>Если свернуть список, следующая проверка его не раскроет. Если ты уже печатаешь команду, ответ проверки не заберёт фокус. После завершения все критерии откроются над разбором.</p>
            </div>
          </div>
        </article>
        <article className={styles.edition} id={editions[3].id} aria-labelledby="terminals-title">
          <DateLink edition={editions[3]} />
          <div className={styles.earlier}>
            <h2 id="terminals-title">Три терминала на одном стенде</h2>
            <div>
              <p>В первой вкладке можно следить за логами, во второй менять конфигурацию, в третьей проверять ответ сервиса. Кнопка «+» открывает новую оболочку. Вывод в фоновых вкладках сохраняется.</p>
              <p>Границу между брифом и терминалом можно двигать мышью или стрелками. Чтобы выйти из терминала с клавиатуры, дважды нажми <kbd>Esc</kbd>.</p>
              <h3>Ссылки на подборки</h3>
              <p>Поиск и фильтры сохраняются в адресе каталога. Чтобы увидеть подборку по ссылке, коллеге нужно сначала войти в тренажёр и затем открыть ссылку. Личный прогресс у каждого останется своим.</p>
            </div>
          </div>
        </article>
        <a className={styles.top} href="#main-content">К началу страницы <span aria-hidden="true">↑</span></a>
      </main>
      <div className="mx-auto max-w-6xl px-4 pb-10"><SiteFooter signedIn={Boolean(user)} /></div>
    </>
  );
}
