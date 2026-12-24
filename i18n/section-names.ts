import type { OutputOnlyId } from "./languages";

/**
 * The section names of the built-in note structures in the languages that have no interface dictionary. Notes in those
 * languages get the English structures (registry `note: "en"`); the program writes these names instead of the English ones
 * (`ai/section-locale.ts`), so the headings are in the language of the text under them.
 */
export type LocalNameLanguage = Exclude<OutputOnlyId, "same-as-input"> | "zh-TW";
const ORDER = [
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "pt",
  "ru",
  "ar",
  "th",
  "vi",
  // Chinese text the AI wrote although another language was asked for: the names of the built-in Chinese structures.
  "zh-TW"
] as const satisfies readonly LocalNameLanguage[];

/** One row per English name, in the order of {@link ORDER}. */
const ROWS: Readonly<Record<string, readonly string[]>> = {
  "Core conclusions": [
    "主な結論",
    "핵심 결론",
    "Conclusiones principales",
    "Conclusions principales",
    "Kernaussagen",
    "Conclusões principais",
    "Основные выводы",
    "الاستنتاجات الرئيسية",
    "ข้อสรุปสำคัญ",
    "Kết luận chính",
    "核心結論"
  ],
  "Background and mechanism": [
    "背景と仕組み",
    "배경과 원리",
    "Contexto y mecanismo",
    "Contexte et mécanisme",
    "Hintergrund und Funktionsweise",
    "Contexto e mecanismo",
    "Контекст и механизм",
    "الخلفية وآلية العمل",
    "ความเป็นมาและกลไก",
    "Bối cảnh và cơ chế",
    "背景與機制"
  ],
  "Disagreements and limits": [
    "見解の相違と限界",
    "이견과 한계",
    "Discrepancias y límites",
    "Désaccords et limites",
    "Widersprüche und Grenzen",
    "Divergências e limites",
    "Разногласия и ограничения",
    "الخلافات والحدود",
    "ข้อโต้แย้งและข้อจำกัด",
    "Bất đồng và giới hạn",
    "不同看法與限制"
  ],
  // The earlier name of the next one: still read in older notes, no longer written.
  "Open questions to check": [
    "確認が必要な点",
    "확인할 질문",
    "Preguntas por comprobar",
    "Questions à vérifier",
    "Offene Fragen",
    "Questões a verificar",
    "Вопросы для проверки",
    "أسئلة تحتاج إلى تحقق",
    "คำถามที่ต้องตรวจสอบ",
    "Câu hỏi cần kiểm chứng",
    "待確認問題"
  ],
  "Worth researching next": [
    "次に調べたいこと",
    "이어서 조사할 주제",
    "Para investigar después",
    "À approfondir ensuite",
    "Als Nächstes zu untersuchen",
    "Para pesquisar a seguir",
    "Что исследовать дальше",
    "مواضيع تستحق البحث لاحقًا",
    "หัวข้อที่ควรศึกษาต่อ",
    "Chủ đề nên nghiên cứu tiếp",
    "可以接著研究"
  ],
  Sources: [
    "情報源",
    "출처",
    "Fuentes",
    "Sources",
    "Quellen",
    "Fontes",
    "Источники",
    "المصادر",
    "แหล่งข้อมูล",
    "Nguồn",
    "來源"
  ],
  Source: [
    "出典",
    "원문 출처",
    "Fuente",
    "Source",
    "Quelle",
    "Fonte",
    "Источник",
    "المصدر",
    "ที่มา",
    "Nguồn trích dẫn",
    "出處"
  ],
  References: [
    "参考資料",
    "참고 자료",
    "Referencias",
    "Références",
    "Referenzen",
    "Referências",
    "Справочные материалы",
    "المراجع",
    "เอกสารอ้างอิง",
    "Tài liệu tham khảo",
    "參考資料"
  ],
  "Update log": [
    "更新履歴",
    "업데이트 기록",
    "Registro de cambios",
    "Journal des mises à jour",
    "Änderungsprotokoll",
    "Registro de atualizações",
    "Журнал обновлений",
    "سجل التحديثات",
    "บันทึกการอัปเดต",
    "Nhật ký cập nhật",
    "更新紀錄"
  ],
  "In one sentence": [
    "一言でいうと",
    "한 문장으로",
    "En una frase",
    "En une phrase",
    "In einem Satz",
    "Em uma frase",
    "Одним предложением",
    "في جملة واحدة",
    "สรุปในประโยคเดียว",
    "Trong một câu",
    "一句話"
  ],
  Why: [
    "なぜそうなるのか",
    "이유",
    "Por qué",
    "Pourquoi",
    "Warum",
    "Por quê",
    "Почему",
    "لماذا",
    "เพราะอะไร",
    "Vì sao",
    "為什麼"
  ],
  Example: ["例", "예시", "Ejemplo", "Exemple", "Beispiel", "Exemplo", "Пример", "مثال", "ตัวอย่าง", "Ví dụ"],
  "How it differs": [
    "似たものとの違い",
    "비슷한 개념과의 차이",
    "En qué se diferencia",
    "Ce qui le distingue",
    "Abgrenzung",
    "Em que se diferencia",
    "Чем отличается",
    "أوجه الاختلاف",
    "ต่างจากสิ่งอื่นอย่างไร",
    "Khác biệt ở đâu",
    "和誰不同"
  ],
  Status: [
    "現在の状況",
    "현재 상태",
    "Estado",
    "État actuel",
    "Stand",
    "Situação",
    "Статус",
    "الحالة",
    "สถานะ",
    "Trạng thái",
    "狀態"
  ],
  "Goal and done-when": [
    "目標と完了条件",
    "목표와 완료 조건",
    "Objetivo y criterio de cierre",
    "Objectif et critère de fin",
    "Ziel und Abschlusskriterien",
    "Objetivo e critério de conclusão",
    "Цель и критерии готовности",
    "الهدف ومعيار الإنجاز",
    "เป้าหมายและเงื่อนไขความสำเร็จ",
    "Mục tiêu và điều kiện hoàn thành",
    "目標與完成條件"
  ],
  "Next step": [
    "次の一歩",
    "다음 단계",
    "Siguiente paso",
    "Prochaine étape",
    "Nächster Schritt",
    "Próximo passo",
    "Следующий шаг",
    "الخطوة التالية",
    "ก้าวต่อไป",
    "Bước tiếp theo",
    "下一步"
  ],
  Steps: ["手順", "단계", "Pasos", "Étapes", "Schritte", "Etapas", "Шаги", "الخطوات", "ขั้นตอน", "Các bước"],
  "Blockers and risks": [
    "障害とリスク",
    "장애물과 위험",
    "Obstáculos y riesgos",
    "Blocages et risques",
    "Hindernisse und Risiken",
    "Obstáculos e riscos",
    "Препятствия и риски",
    "العوائق والمخاطر",
    "อุปสรรคและความเสี่ยง",
    "Trở ngại và rủi ro",
    "阻礙與風險"
  ],
  "Expected output": [
    "期待される成果",
    "예상 결과물",
    "Resultado esperado",
    "Résultat attendu",
    "Erwartetes Ergebnis",
    "Resultado esperado",
    "Ожидаемый результат",
    "المخرجات المتوقعة",
    "ผลลัพธ์ที่คาดหวัง",
    "Kết quả dự kiến",
    "預期產出"
  ],
  Summary: [
    "要約",
    "요약",
    "Resumen",
    "Résumé",
    "Zusammenfassung",
    "Resumo",
    "Краткое содержание",
    "الملخص",
    "สรุป",
    "Tóm tắt",
    "摘要"
  ],
  "Source text or data": [
    "原文またはデータ",
    "원문 또는 데이터",
    "Texto o datos originales",
    "Texte ou données d'origine",
    "Originaltext oder Daten",
    "Texto ou dados originais",
    "Исходный текст или данные",
    "النص الأصلي أو البيانات",
    "ข้อความหรือข้อมูลต้นฉบับ",
    "Văn bản hoặc dữ liệu gốc",
    "原文或數據"
  ],
  "How it was obtained": [
    "入手方法",
    "입수 방법",
    "Cómo se obtuvo",
    "Mode d'obtention",
    "Herkunft und Erhebung",
    "Como foi obtido",
    "Как получено",
    "كيفية الحصول عليها",
    "วิธีที่ได้มา",
    "Cách thu thập",
    "怎麼得到的"
  ],
  Credibility: [
    "信頼性",
    "신뢰성",
    "Credibilidad",
    "Crédibilité",
    "Glaubwürdigkeit",
    "Credibilidade",
    "Достоверность",
    "الموثوقية",
    "ความน่าเชื่อถือ",
    "Độ tin cậy",
    "可信度"
  ],
  "Related topics": [
    "関連する議題",
    "관련 주제",
    "Temas relacionados",
    "Sujets liés",
    "Verwandte Themen",
    "Temas relacionados",
    "Связанные темы",
    "موضوعات ذات صلة",
    "หัวข้อที่เกี่ยวข้อง",
    "Chủ đề liên quan",
    "和哪些議題有關"
  ],
  Conclusion: [
    "結論",
    "결론",
    "Conclusión",
    "Conclusion",
    "Fazit",
    "Conclusão",
    "Вывод",
    "الاستنتاج",
    "ข้อสรุป",
    "Kết luận",
    "結論"
  ],
  Confidence: [
    "確信度",
    "확신 정도",
    "Grado de confianza",
    "Degré de confiance",
    "Sicherheit der Aussage",
    "Grau de confiança",
    "Степень уверенности",
    "درجة الثقة",
    "ระดับความมั่นใจ",
    "Mức độ chắc chắn",
    "信心"
  ],
  Basis: [
    "根拠",
    "근거",
    "Fundamento",
    "Fondement",
    "Grundlage",
    "Fundamento",
    "Обоснование",
    "الأساس",
    "หลักฐานรองรับ",
    "Cơ sở",
    "依據"
  ],
  "What would change it": [
    "結論が変わる条件",
    "결론이 바뀌는 조건",
    "Qué la cambiaría",
    "Ce qui la changerait",
    "Was das Fazit ändern würde",
    "O que a mudaria",
    "Что изменит вывод",
    "ما الذي قد يغيّره",
    "สิ่งที่จะเปลี่ยนข้อสรุป",
    "Điều gì sẽ làm thay đổi kết luận",
    "什麼會改變這個結論"
  ],
  Scope: [
    "適用範囲",
    "적용 범위",
    "Alcance",
    "Portée",
    "Geltungsbereich",
    "Âmbito",
    "Область применения",
    "النطاق",
    "ขอบเขต",
    "Phạm vi",
    "適用範圍"
  ],
  "Impact and next steps": [
    "影響と次のステップ",
    "영향과 다음 단계",
    "Impacto y próximos pasos",
    "Impact et prochaines étapes",
    "Auswirkungen und nächste Schritte",
    "Impacto e próximos passos",
    "Последствия и следующие шаги",
    "الأثر والخطوات التالية",
    "ผลกระทบและก้าวต่อไป",
    "Tác động và bước tiếp theo",
    "影響與下一步"
  ],
  "When to use": [
    "使う場面",
    "사용하는 경우",
    "Cuándo usarlo",
    "Quand l'utiliser",
    "Wann anwenden",
    "Quando usar",
    "Когда применять",
    "متى يُستخدم",
    "ใช้เมื่อไร",
    "Khi nào dùng",
    "適用情境"
  ],
  "How to do it": [
    "やり方",
    "방법",
    "Cómo hacerlo",
    "Comment faire",
    "Vorgehen",
    "Como fazer",
    "Как это делать",
    "طريقة التنفيذ",
    "วิธีทำ",
    "Cách làm",
    "做法"
  ],
  "Common mistakes": [
    "よくある間違い",
    "흔한 실수",
    "Errores comunes",
    "Erreurs fréquentes",
    "Häufige Fehler",
    "Erros comuns",
    "Типичные ошибки",
    "أخطاء شائعة",
    "ข้อผิดพลาดที่พบบ่อย",
    "Lỗi thường gặp",
    "常見錯誤"
  ],
  "Decision rules": [
    "判断のルール",
    "판단 기준",
    "Reglas de decisión",
    "Règles de décision",
    "Entscheidungsregeln",
    "Regras de decisão",
    "Правила выбора",
    "قواعد القرار",
    "หลักการตัดสินใจ",
    "Quy tắc quyết định",
    "判斷準則"
  ],
  Claim: [
    "主張",
    "주장",
    "Afirmación",
    "Affirmation",
    "Behauptung",
    "Afirmação",
    "Утверждение",
    "الادعاء",
    "ข้ออ้าง",
    "Luận điểm",
    "主張"
  ],
  "Current judgment": [
    "現時点の判断",
    "현재 판단",
    "Valoración actual",
    "Jugement actuel",
    "Aktuelle Einschätzung",
    "Avaliação atual",
    "Текущая оценка",
    "الحكم الحالي",
    "การประเมินในตอนนี้",
    "Đánh giá hiện tại",
    "目前判斷"
  ],
  "If true we would see": [
    "正しければ見られること",
    "맞다면 나타날 현상",
    "Si es cierta, veríamos",
    "Si c'est vrai, on verrait",
    "Wenn es stimmt, sähe man",
    "Se for verdade, veríamos",
    "Если верно, мы увидим",
    "ما سنراه لو صحّ",
    "ถ้าจริงเราจะเห็น",
    "Nếu đúng ta sẽ thấy",
    "如果成立會看到"
  ],
  "What would refute it": [
    "反証になること",
    "반증이 될 것",
    "Qué la refutaría",
    "Ce qui la réfuterait",
    "Was es widerlegen würde",
    "O que a refutaria",
    "Что это опровергнет",
    "ما الذي ينفيه",
    "สิ่งที่จะหักล้าง",
    "Điều gì sẽ bác bỏ",
    "什麼會推翻它"
  ],
  "How to test": [
    "検証方法",
    "검증 방법",
    "Cómo comprobarla",
    "Comment la vérifier",
    "Wie man es prüft",
    "Como testar",
    "Как проверить",
    "طريقة الاختبار",
    "วิธีทดสอบ",
    "Cách kiểm chứng",
    "驗證方式"
  ],
  "Sources from earlier research": [
    "以前の調査の情報源",
    "이전 조사의 출처",
    "Fuentes de la investigación anterior",
    "Sources de la recherche précédente",
    "Quellen der früheren Recherche",
    "Fontes da pesquisa anterior",
    "Источники прошлого исследования",
    "مصادر البحث السابق",
    "แหล่งข้อมูลจากการค้นคว้าครั้งก่อน",
    "Nguồn từ lần nghiên cứu trước",
    "先前研究的來源"
  ],
  "Evidence table": [
    "証拠の比較",
    "증거 비교",
    "Tabla de pruebas",
    "Tableau des preuves",
    "Belege im Vergleich",
    "Quadro de evidências",
    "Таблица доказательств",
    "جدول الأدلة",
    "ตารางหลักฐาน",
    "Bảng bằng chứng",
    "證據對照"
  ]
};

/** "No new information in this task." for a section with nothing to say. */
const NOTHING_NEW: readonly string[] = [
  "今回、新しい情報はありません。",
  "이번 작업에서 새로운 정보가 없습니다.",
  "No hay información nueva en esta tarea.",
  "Aucune nouvelle information dans cette tâche.",
  "Keine neuen Informationen in dieser Aufgabe.",
  "Nenhuma informação nova nesta tarefa.",
  "В этой задаче нет новой информации.",
  "لا توجد معلومات جديدة في هذه المهمة.",
  "ไม่มีข้อมูลใหม่ในงานนี้",
  "Không có thông tin mới trong tác vụ này.",
  "本次無新增內容。"
];

/**
 * The fixed phrases the English prompts ask the AI to write ("To check:", "Insufficient information"), and the colon after
 * them, in the order of {@link ORDER}. The Chinese ones are the phrases the Chinese prompts ask for.
 */
const PHRASES: Readonly<Record<string, readonly string[]>> = {
  "To check": [
    "要確認",
    "확인 필요",
    "Por verificar",
    "À vérifier",
    "Zu prüfen",
    "A verificar",
    "Требует проверки",
    "يحتاج إلى تحقق",
    "ต้องตรวจสอบ",
    "Cần kiểm tra",
    "待查"
  ],
  "Insufficient information": [
    "情報不足",
    "정보 부족",
    "Información insuficiente",
    "Informations insuffisantes",
    "Unzureichende Informationen",
    "Informação insuficiente",
    "Недостаточно информации",
    "معلومات غير كافية",
    "ข้อมูลไม่เพียงพอ",
    "Không đủ thông tin",
    "現有資料不足"
  ],
  ":": ["：", ": ", ": ", " : ", ": ", ": ", ": ", ": ", ": ", ": ", "："]
};
/** The phrase `english` ("To check", "Insufficient information" or ":") in `language`. */
export const localPhrase = (
  english: "To check" | "Insufficient information" | ":",
  language: LocalNameLanguage
): string => PHRASES[english][ORDER.indexOf(language)];
/** "To check" in every one of these languages, as a summary that is still open starts with it. */
export const LOCAL_TO_CHECK: readonly string[] = PHRASES["To check"];

const keyOf = (name: string): string => name.trim().toLocaleLowerCase();
/** Every name in the table, in every language. */
export const everySectionName = (): readonly string[] =>
  Object.entries(ROWS).flatMap(([english, row]) => [english, ...row]);
const byEnglish = new Map(Object.entries(ROWS).map(([english, row]) => [keyOf(english), row]));

/** The name in `language` of a built-in section called `english`; undefined for any other name. */
export const localSectionName = (english: string, language: LocalNameLanguage): string | undefined =>
  byEnglish.get(keyOf(english))?.[ORDER.indexOf(language)];
/**
 * Every spelling of a built-in section called `english` in a language that has no interface dictionary (none for any other
 * name). The Chinese one is not here: it belongs to the Chinese structures.
 */
export const localSectionNames = (english: string): readonly string[] =>
  byEnglish.get(keyOf(english))?.filter((_, index) => ORDER[index] !== "zh-TW") ?? [];
/** Whether the headings of a note in `language` follow its text. Chinese notes have structures and an interface dictionary of their own. */
export const headingsFollowText = (language: string): boolean => language !== "zh-TW" && language !== "zh-CN";
export const localNothingNew = (language: LocalNameLanguage): string => NOTHING_NEW[ORDER.indexOf(language)];
/** The "nothing new" sentences in every one of these languages, as they are written. */
export const LOCAL_NOTHING_NEW: readonly string[] = NOTHING_NEW;

/** The titles of callout boxes (`> [!summary]`) by type, in the order of {@link ORDER}; the Chinese ones are in the dictionary. */
const CALLOUTS: Readonly<Record<string, readonly string[]>> = {
  "summary,abstract,tldr": [
    "要約",
    "요약",
    "Resumen",
    "Résumé",
    "Zusammenfassung",
    "Resumo",
    "Сводка",
    "ملخص",
    "สรุป",
    "Tóm tắt"
  ],
  note: ["メモ", "메모", "Nota", "Note", "Notiz", "Nota", "Заметка", "ملاحظة", "บันทึก", "Ghi chú"],
  info: [
    "情報",
    "정보",
    "Información",
    "Information",
    "Information",
    "Informação",
    "Информация",
    "معلومات",
    "ข้อมูล",
    "Thông tin"
  ],
  todo: [
    "やること",
    "할 일",
    "Por hacer",
    "À faire",
    "Zu erledigen",
    "A fazer",
    "Нужно сделать",
    "للتنفيذ",
    "สิ่งที่ต้องทำ",
    "Việc cần làm"
  ],
  "tip,hint": ["ヒント", "팁", "Consejo", "Conseil", "Tipp", "Dica", "Совет", "نصيحة", "เคล็ดลับ", "Mẹo"],
  important: [
    "重要",
    "중요",
    "Importante",
    "Important",
    "Wichtig",
    "Importante",
    "Важно",
    "مهم",
    "สำคัญ",
    "Quan trọng"
  ],
  "success,check,done": [
    "成功",
    "성공",
    "Correcto",
    "Réussi",
    "Erfolg",
    "Sucesso",
    "Успешно",
    "نجاح",
    "สำเร็จ",
    "Thành công"
  ],
  "question,help,faq": [
    "質問",
    "질문",
    "Pregunta",
    "Question",
    "Frage",
    "Pergunta",
    "Вопрос",
    "سؤال",
    "คำถาม",
    "Câu hỏi"
  ],
  example: ["例", "예시", "Ejemplo", "Exemple", "Beispiel", "Exemplo", "Пример", "مثال", "ตัวอย่าง", "Ví dụ"],
  "warning,caution,attention": [
    "注意",
    "주의",
    "Atención",
    "Attention",
    "Achtung",
    "Atenção",
    "Внимание",
    "تنبيه",
    "ข้อควรระวัง",
    "Chú ý"
  ],
  "failure,fail,missing": [
    "失敗",
    "실패",
    "Fallo",
    "Échec",
    "Fehlgeschlagen",
    "Falha",
    "Неудача",
    "فشل",
    "ล้มเหลว",
    "Thất bại"
  ],
  "danger,error": ["危険", "위험", "Peligro", "Danger", "Gefahr", "Perigo", "Опасно", "خطر", "อันตราย", "Nguy hiểm"],
  bug: ["不具合", "버그", "Error", "Bogue", "Fehler", "Erro", "Ошибка", "خلل", "ข้อบกพร่อง", "Lỗi"],
  "quote,cite": [
    "引用",
    "인용",
    "Cita",
    "Citation",
    "Zitat",
    "Citação",
    "Цитата",
    "اقتباس",
    "คำพูดอ้างอิง",
    "Trích dẫn"
  ]
};
/** Whether the callout titles of `language` are in the dictionary and not in {@link CALLOUTS}. */
export const inDictionary = (language: LocalNameLanguage): language is "zh-TW" => language === "zh-TW";
/** The title of each callout type in `language`. */
export const localCalloutTitles = (language: Exclude<LocalNameLanguage, "zh-TW">): Map<string, string> =>
  new Map(
    Object.entries(CALLOUTS).flatMap(([types, row]) =>
      types.split(",").map(type => [type, row[ORDER.indexOf(language)]] as const)
    )
  );
