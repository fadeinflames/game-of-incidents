export const dynamic = "force-dynamic";
export const metadata = { title: "Установка на iPhone и iPad" };

export default function InstallPage() {
  return <main className="mx-auto max-w-2xl px-4 py-8" style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
    <a className="btn mb-5" href="/scenarios">← К сценариям</a>
    <h1 className="text-2xl font-semibold">Установка на iPhone или iPad</h1>
    <ol className="mt-5 list-inside list-decimal space-y-3 text-fg">
      <li>Откройте адрес этого сервера в Safari.</li>
      <li>Нажмите «Поделиться», затем «На экран “Домой”».</li>
      <li>Если переключатель «Открыть как веб-приложение» доступен, включите его.</li>
      <li>Нажмите «Добавить». Установка привязана к адресу сервера.</li>
    </ol>
    <p className="mt-5 text-muted">Safari и установленная PWA могут иметь разные сеансы. При первом запуске войдите в аккаунт этого сервера.</p>
    <p className="mt-4">Если пункта нет, прокрутите меню «Поделиться» и проверьте список «Изменить действия». На iPad кнопка «Поделиться» обычно находится у адресной строки.</p>
    <p className="mt-4">Когда появится обновление, завершите тренировку и закройте все окна этого сервера. При следующем открытии приложение обновится. Иконка останется на месте.</p>
    <a className="mt-4 inline-block text-accent underline" href="https://support.apple.com/ru-ru/guide/iphone/iphea86e5236/ios">Подробная инструкция Apple</a>
  </main>;
}
