// Landing: what the platform is for and how a session works. Public; signed-in users get a shortcut to the catalog.
import Link from "next/link";
import { Prisma, prisma } from "@wom/db";
import { getCurrentUser } from "@/lib/auth";
import { registrationEnabled } from "@/lib/env";
import { SiteFooter } from "@/components/site-footer";
import styles from "./landing.module.css";

export const dynamic = "force-dynamic";

const STEPS = [
  {
    n: "1",
    title: "Выбери сценарий или крути колесо",
    text: "В каталоге можно выбрать уровень от Junior до Senior и тип стенда — Linux или Kubernetes. Колесо предложит случайный кейс с учётом твоих фильтров.",
  },
  {
    n: "2",
    title: "Запусти стенд",
    text: "Для тебя поднимется контейнер с Debian или кластер kind с приложениями. Linux стартует за секунды, Kubernetes обычно за одну-три минуты. Оценка есть в брифе.",
  },
  {
    n: "3",
    title: "Найди причину и восстанови сервис",
    text: "В браузере откроется терминал. На Linux у дежурного есть sudo, в кластере — kubectl. Если расследование зашло в тупик, первую подсказку можно открыть бесплатно.",
  },
  {
    n: "4",
    title: "Проверь результат и открой разбор",
    text: "Проверка покажет, восстановился ли сервис и выполнены ли условия кейса. В разборе можно сопоставить свои наблюдения и команды с эталонным решением.",
  },
];

const FEATURES = [
  { title: "Подсказки по ходу расследования", text: "Если застрял, открой подсказку в сессии. В сценариях с учебной версией можно пройти диагностику по шагам и узнать, зачем нужна каждая команда." },
  { title: "Кейсы по постмортемам", text: "Можно расследовать зависшую раскатку, сбой из-за квоты или шторм из CronJob. На свежем стенде модератор проверяет, что сбой воспроизводится, эталонное решение помогает, а обход проверки не засчитывается." },
  { title: "Баллы и история", text: "За решение можно получить до 100 баллов. У каждой подсказки указан штраф. В истории сохраняются результат, время и разбор." },
  { title: "Свои сценарии", text: "В разделе для авторов есть промпт для сборки сценария из постмортема. Описание, Dockerfile или манифесты и скрипты поломки, проверки и решения загружаются одним ZIP-архивом. Перед публикацией сценарий проверяет модератор." },
  { title: "Изолированные стенды", text: "Каждая сессия получает отдельный контейнер или кластер под rootless Docker с лимитами CPU и памяти, без выхода в интернет. Скрипты проверки хранятся вне стенда. Когда время жизни истекает, стенд удаляется." },
];

export default async function Home() {
  const user = await getCurrentUser();
  const signUp = registrationEnabled();
  const entry = user ? "/scenarios" : signUp ? "/register" : "/login";
  const entryLabel = user ? "Открыть каталог" : signUp ? "Создать аккаунт и начать" : "Войти в тренажёр";
  // a teaching copy ("tutorial" tag) is the same case as its regular twin: it is not counted a second time
  const playable = { isPublished: true, NOT: { tags: { has: "tutorial" } } };
  const [scenarios, kubernetes] = await Promise.all([
    prisma.scenario.count({ where: { ...playable, environmentJson: { not: Prisma.AnyNull } } }),
    prisma.scenario.count({ where: { ...playable, environmentJson: { path: ["kind"], equals: "kubernetes" } } }),
  ]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-12">
      <a className="skip-link" href="#main-content">К содержанию</a>
      <header className={styles.masthead}>
        <div className={styles.identity}>
          <span className="flex items-center gap-2 font-semibold">
            <span aria-hidden="true" className="brand-mark">!</span>
            Game of Incidents
          </span>
          <span className={styles.description}>тренажёр для инженеров и дежурных</span>
        </div>
        <nav aria-label="Навигация" className={styles.navigation}>
          {user && <span className="hidden max-w-44 truncate text-muted md:inline">{user.username}</span>}
          <Link href="/changelog">Что нового</Link>
          <Link href={user ? "/scenarios" : "/login"}>{user ? "К сценариям" : "Войти"}</Link>
        </nav>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className={styles.hero}>
          <div>
            <p className={styles.caseMeta}>Пример тренировки <span aria-hidden="true">·</span> Linux‑хост</p>
            <h1>Nginx отдаёт <span>502</span></h1>
            <p className={styles.lead}>
              После ночного релиза посетители не могут открыть главную страницу.
              У тебя есть терминал на <code>web-01</code>. С чего начнёшь?
            </p>
            <div className={styles.actions}>
              <Link href={entry} className="btn btn-primary min-h-11 px-5" data-testid="landing-cta">
                {entryLabel} <span aria-hidden="true">→</span>
              </Link>
              <a href="#how" className={styles.secondary}>Как проходит сессия</a>
            </div>
            {!user && (
              <p className="mt-3 text-xs text-muted">
                {signUp ? "Для регистрации достаточно логина и пароля." : "Логин и пароль выдаёт администратор."}
              </p>
            )}
          </div>

          <figure className={styles.log}>
            <figcaption>
              <span>Журнал дежурного</span>
              <span className={styles.host}>web-01</span>
            </figcaption>
            <ol role="list" className={styles.timeline}>
              <li><time dateTime="03:10">03:10</time><span>Пайплайн завершил деплой <code>app v2.3.1</code></span></li>
              <li><time dateTime="03:43">03:43</time><span>Сработал алерт <code>HTTP5xxRate &gt; 50%</code></span></li>
              <li><time dateTime="03:52">03:52</time><span>Дежурный проверяет ответ сервера</span></li>
            </ol>
            <pre className={styles.transcript}><code><span className={styles.prompt}>$</span> curl -sI http://127.0.0.1/{"\n"}
              <span className={styles.error}>HTTP/1.1 502 Bad Gateway</span>{"\n\n"}
              <span className={styles.prompt}>$</span> sudo tail -n1 /var/log/nginx/error.log{"\n"}
              <span className={styles.output}>… connect() failed (111: Connection refused){"\n"}while connecting to upstream …</span></code></pre>
          </figure>
        </section>

        <div className={styles.facts}>
          <dl>
            <div><dt>Всего сценариев</dt><dd>{scenarios}</dd></div>
            <div><dt>Kubernetes</dt><dd>{kubernetes}</dd></div>
            <div><dt>Linux</dt><dd>{scenarios - kubernetes}</dd></div>
          </dl>
          <p data-testid="desktop-note">С телефона удобно выбирать сценарии и читать разборы. Для работы в терминале пригодится клавиатура.</p>
        </div>

        <section id="how" className={styles.section}>
          <h2 className={styles.sectionTitle}>Как проходит сессия</h2>
          <ol role="list" className={styles.steps}>
            {STEPS.map((s) => (
              <li key={s.n}>
                <span aria-hidden="true" className={styles.stepNo}>{s.n}</span>
                <div><h3>{s.title}</h3><p>{s.text}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Зачем это нужно</h2>
          <div className={styles.audiences}>
            <div>
              <h3>Инженеру</h3>
              <p>
                В учебном кейсе можно пройти диагностику с пояснениями к командам. Затем попробуй найти причину самостоятельно в обычной версии.
              </p>
            </div>
            <div>
              <h3>Команде</h3>
              <p>
                Дайте коллегам один и тот же инцидент. Каждый получит свой стенд, а после тренировки вы сможете сравнить, какие сигналы помогли найти причину.
              </p>
            </div>
            <div>
              <h3>Ментору</h3>
              <p>
                Из постмортема можно собрать тренировку для команды. После проверки модератором у участников появится свой кейс с живым стендом, разбором и подсказками.
              </p>
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Что внутри</h2>
          <div className={styles.features}>
            {FEATURES.map((f) => (
              <div key={f.title}>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.footerCta}>
          <h2 className={styles.sectionTitle}>Выбери своё дежурство</h2>
          <Link href={entry} className="btn btn-primary">{entryLabel}</Link>
        </section>
      </main>

      <SiteFooter signedIn={Boolean(user)} />
    </div>
  );
}
