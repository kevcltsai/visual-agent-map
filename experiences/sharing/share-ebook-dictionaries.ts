import type { EbookUi } from "./share-ebook-text";

/**
 * Ebook interface text for the translation languages the plugin has no interface dictionary for (ja, ko, es). Like
 * share-viewer-dictionaries.ts these strings are NOT native-reviewed yet. zh-TW, zh-CN and en come from the plugin
 * dictionaries (share-ebook-text.ts).
 */
export type ShareEbookExtraLanguage = "ja" | "ko" | "es";

export const SHARE_EBOOK_UI_EXTRA: Readonly<Record<ShareEbookExtraLanguage, EbookUi>> = {
  ja: {
    contents: "目次",
    prologue: "はじめに",
    endMatter: "巻末",
    endMatterDesc: "注釈、出典、奥付",
    startReading: "読み始める",
    continueReading: "続きから読む：{0}",
    chapterName: "第{0}章",
    chapterCount: "{0}章",
    previousChapter: "前の章",
    nextChapter: "次の章",
    figure: "図 {0}",
    chapterNotes: "この章の注釈と出典 {0} 件（巻末に収録）",
    notesAndSources: "注釈と出典",
    imprint: "VAM 出版",
    invite: "この本は VAM で作られました。あなたも作れます",
    aboutVam: "VAM について",
    madeWith: "本書は VAM で制作",
    exportedOn: "書き出し日：{0}",
    licenseLabel: "ライセンス",
    showTools: "ツールバーを表示",
    atlasChoose: "ひとつ選んでください。最後にもう一度たずねます。",
    atlasNoChoice: "最初はまだ選んでいませんでした。",
    atlasChose: "最初に選んだのは「{0}」でした。",
    atlasSame: "反対を選んだ人に、どんな理由を伝えますか。",
    atlasChanged: "答えが変わりました。どこで心が動きましたか。"
  },
  ko: {
    contents: "목차",
    prologue: "머리말",
    endMatter: "책 끝",
    endMatterDesc: "주석, 출처, 판권",
    startReading: "읽기 시작",
    continueReading: "이어 읽기: {0}",
    chapterName: "제{0}장",
    chapterCount: "{0}개 장",
    previousChapter: "이전 장",
    nextChapter: "다음 장",
    figure: "그림 {0}",
    chapterNotes: "이 장의 주석과 출처 {0}건 (책 끝에 수록)",
    notesAndSources: "주석과 출처",
    imprint: "VAM 출판",
    invite: "이 책은 VAM으로 만들었습니다. 당신도 만들 수 있어요",
    aboutVam: "VAM 알아보기",
    madeWith: "이 책은 VAM으로 제작",
    exportedOn: "내보낸 날짜: {0}",
    licenseLabel: "라이선스",
    showTools: "도구 모음 표시",
    atlasChoose: "하나를 고르세요. 끝에서 다시 묻습니다.",
    atlasNoChoice: "처음에는 아직 고르지 않았습니다.",
    atlasChose: "처음에 고른 답: {0}",
    atlasSame: "다른 쪽을 고른 사람에게 어떤 이유를 말하겠습니까?",
    atlasChanged: "답이 바뀌었습니다. 무엇이 마음을 움직였습니까?"
  },
  es: {
    contents: "Contenido",
    prologue: "Prólogo",
    endMatter: "Final del libro",
    endMatterDesc: "Notas, fuentes y créditos",
    startReading: "Empezar a leer",
    continueReading: "Seguir leyendo: {0}",
    chapterName: "Capítulo {0}",
    chapterCount: "{0} capítulos",
    previousChapter: "Capítulo anterior",
    nextChapter: "Capítulo siguiente",
    figure: "Figura {0}",
    chapterNotes: "{0} notas y fuentes de este capítulo (al final del libro)",
    notesAndSources: "Notas y fuentes",
    imprint: "Un libro VAM",
    invite: "Este libro está hecho con VAM. Tú también puedes hacer uno.",
    aboutVam: "Conoce VAM",
    madeWith: "Hecho con VAM",
    exportedOn: "Exportado el {0}",
    licenseLabel: "Licencia",
    showTools: "Mostrar barra de herramientas",
    atlasChoose: "Elige una. Al final se te preguntará otra vez.",
    atlasNoChoice: "Al principio no elegiste ninguna.",
    atlasChose: "Al principio elegiste: {0}",
    atlasSame: "¿Qué le dirías a quien eligió la otra?",
    atlasChanged: "Cambiaste de respuesta. ¿Qué te hizo cambiar?"
  }
};
