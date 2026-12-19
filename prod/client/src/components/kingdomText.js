// Тексты «Витрины королевств» на всех языках игры (отдельным файлом, чтобы не трогать общие словари).
const T = {
  ru: {
    tabLikes: "Лайки", likesEmpty: "Пока никто не получил лайк. Откройте королевство игрока и нажмите «Нравится»",
    giftD: "Спишется с вашего баланса в игре и сразу придёт игроку. Вернуть нельзя. До {n} GRAM в день.", giftBtn: "Подарить {n} GRAM", giftBal: "Можно подарить: {n} GRAM", giftNo: "Этому игроку пока нельзя подарить", giftOk: "Подарок отправлен: {n} GRAM", giftErr: "Не получилось. GRAM не списаны, попробуйте ещё раз", giftNet: "Нет связи. Нажмите ещё раз: дважды не спишется", e_low_balance: "Не хватает GRAM. Бонусные GRAM дарить нельзя", e_house_money: "Выигранное в играх можно дарить после пополнения на эту сумму", e_blocked: "Подарки для вашего аккаунта закрыты, напишите в поддержку",
    nowShown: 'Королевство снова видно всем',
    hint: 'Нажмите на игрока, чтобы увидеть его королевство', mine: 'Моё королевство', how: 'Как украсить', back: 'Назад', kingdom: 'Королевство',
    loading: 'Открываем ворота…', error: 'Не удалось открыть королевство', retry: 'Повторить', hiddenT: 'Игрок скрыл своё королевство',
    std: 'Игрок ещё не заходил после обновления, поэтому предметы стоят по умолчанию', stdMine: 'Ваша расстановка появится здесь через несколько секунд на главном экране',
    like: 'Нравится', unlike: 'Убрать «Нравится»', likes: 'Отметок «Нравится»', hide: 'Скрыть от других', show: 'Показать другим', isHidden: 'Скрыто: другие игроки не видят ваше королевство',
    gift: 'Подарить', giftT: 'Подарок королевству',

 e_day_limit: 'На сегодня лимит подарков исчерпан', e_gifts_off: 'Подарки пока выключены', e_any: 'Не получилось, попробуйте ещё раз',
  },
  en: {
    tabLikes: "Likes", likesEmpty: "No likes yet. Open a player’s kingdom and tap Like",
    giftD: "Taken from your in-game balance and delivered to the player at once. It cannot be undone. Up to {n} GRAM per day.", giftBtn: "Gift {n} GRAM", giftBal: "You can gift: {n} GRAM", giftNo: "This player cannot receive gifts yet", giftOk: "Gift sent: {n} GRAM", giftErr: "It did not work. No GRAM was taken, please try again", giftNet: "No connection. Tap again: you will not be charged twice", e_low_balance: "Not enough GRAM. Bonus GRAM cannot be gifted", e_house_money: "Game winnings can be gifted after a deposit of the same amount", e_blocked: "Gifts are closed for your account, please contact support",
    nowShown: 'Your kingdom is visible again',
    hint: 'Tap a player to see their kingdom', mine: 'My kingdom', how: 'How to decorate', back: 'Back', kingdom: 'Kingdom',
    loading: 'Opening the gates…', error: 'Could not open the kingdom', retry: 'Retry', hiddenT: 'This player has hidden their kingdom',
    std: 'This player has not been in since the update, so items stand in their default places', stdMine: 'Your layout will appear here after a few seconds on the main screen',
    like: 'Like', unlike: 'Remove like', likes: 'Likes', hide: 'Hide from others', show: 'Show to others', isHidden: 'Hidden: other players cannot see your kingdom',
    gift: 'Gift', giftT: 'A gift for the kingdom',

 e_day_limit: 'Daily gift limit reached', e_gifts_off: 'Gifts are switched off for now', e_any: 'Something went wrong, please try again',
  },
  uk: {
    tabLikes: "Лайки", likesEmpty: "Поки ніхто не отримав лайк. Відкрийте королівство гравця й натисніть «Подобається»",
    giftD: "Спишеться з вашого балансу в грі й одразу надійде гравцю. Повернути не можна. До {n} GRAM на день.", giftBtn: "Подарувати {n} GRAM", giftBal: "Можна подарувати: {n} GRAM", giftNo: "Цьому гравцю поки не можна подарувати", giftOk: "Подарунок надіслано: {n} GRAM", giftErr: "Не вдалося. GRAM не списано, спробуйте ще раз", giftNet: "Немає зв’язку. Натисніть ще раз: двічі не спишеться", e_low_balance: "Не вистачає GRAM. Бонусні GRAM дарувати не можна", e_house_money: "Вигране в іграх можна дарувати після поповнення на цю суму", e_blocked: "Подарунки для вашого акаунта закриті, напишіть у підтримку",
    nowShown: 'Королівство знову бачать усі',
    hint: 'Натисніть на гравця, щоб побачити його королівство', mine: 'Моє королівство', how: 'Як прикрасити', back: 'Назад', kingdom: 'Королівство',
    loading: 'Відчиняємо браму…', error: 'Не вдалося відкрити королівство', retry: 'Повторити', hiddenT: 'Гравець приховав своє королівство',
    std: 'Гравець ще не заходив після оновлення, тому предмети стоять за замовчуванням', stdMine: 'Ваша розстановка з’явиться тут за кілька секунд на головному екрані',
    like: 'Подобається', unlike: 'Прибрати «Подобається»', likes: 'Позначок «Подобається»', hide: 'Приховати від інших', show: 'Показати іншим', isHidden: 'Приховано: інші гравці не бачать ваше королівство',
    gift: 'Подарувати', giftT: 'Подарунок королівству',

 e_day_limit: 'Ліміт подарунків на сьогодні вичерпано', e_gifts_off: 'Подарунки поки вимкнені', e_any: 'Не вдалося, спробуйте ще раз',
  },
  es: {
    tabLikes: "Me gusta", likesEmpty: "Aún no hay me gusta. Abre el reino de un jugador y pulsa «Me gusta»",
    giftD: "Se descuenta de tu saldo del juego y llega al jugador al instante. No se puede deshacer. Hasta {n} GRAM al día.", giftBtn: "Regalar {n} GRAM", giftBal: "Puedes regalar: {n} GRAM", giftNo: "Este jugador aún no puede recibir regalos", giftOk: "Regalo enviado: {n} GRAM", giftErr: "No funcionó. No se descontó GRAM, inténtalo de nuevo", giftNet: "Sin conexión. Toca otra vez: no se cobrará dos veces", e_low_balance: "No hay suficiente GRAM. Los GRAM de bono no se regalan", e_house_money: "Lo ganado en juegos se puede regalar tras depositar la misma cantidad", e_blocked: "Los regalos están cerrados para tu cuenta, escribe a soporte",
    nowShown: 'Tu reino vuelve a ser visible',
    hint: 'Toca a un jugador para ver su reino', mine: 'Mi reino', how: 'Cómo decorar', back: 'Atrás', kingdom: 'Reino',
    loading: 'Abriendo las puertas…', error: 'No se pudo abrir el reino', retry: 'Reintentar', hiddenT: 'Este jugador ocultó su reino',
    std: 'El jugador aún no ha entrado desde la actualización: los objetos están en su lugar por defecto', stdMine: 'Tu diseño aparecerá aquí tras unos segundos en la pantalla principal',
    like: 'Me gusta', unlike: 'Quitar me gusta', likes: 'Me gusta', hide: 'Ocultar a los demás', show: 'Mostrar a los demás', isHidden: 'Oculto: los demás no ven tu reino',
    gift: 'Regalar', giftT: 'Un regalo para el reino',

 e_day_limit: 'Límite diario de regalos alcanzado', e_gifts_off: 'Los regalos están desactivados por ahora', e_any: 'Algo salió mal, inténtalo de nuevo',
  },
  pt: {
    tabLikes: "Curtidas", likesEmpty: "Ainda não há curtidas. Abra o reino de um jogador e toque em «Curtir»",
    giftD: "Sai do seu saldo do jogo e chega ao jogador na hora. Não dá para desfazer. Até {n} GRAM por dia.", giftBtn: "Presentear {n} GRAM", giftBal: "Você pode dar: {n} GRAM", giftNo: "Este jogador ainda não pode receber presentes", giftOk: "Presente enviado: {n} GRAM", giftErr: "Não deu certo. Nenhum GRAM foi descontado, tente de novo", giftNet: "Sem conexão. Toque de novo: não será cobrado duas vezes", e_low_balance: "GRAM insuficiente. GRAM de bônus não pode ser dado", e_house_money: "Ganhos em jogos podem ser dados após depositar o mesmo valor", e_blocked: "Presentes estão fechados para sua conta, fale com o suporte",
    nowShown: 'Seu reino está visível de novo',
    hint: 'Toque em um jogador para ver o reino dele', mine: 'Meu reino', how: 'Como decorar', back: 'Voltar', kingdom: 'Reino',
    loading: 'Abrindo os portões…', error: 'Não foi possível abrir o reino', retry: 'Tentar de novo', hiddenT: 'Este jogador ocultou o reino',
    std: 'O jogador ainda não entrou desde a atualização: os itens estão na posição padrão', stdMine: 'Seu layout aparecerá aqui após alguns segundos na tela principal',
    like: 'Curtir', unlike: 'Remover curtida', likes: 'Curtidas', hide: 'Ocultar dos outros', show: 'Mostrar aos outros', isHidden: 'Oculto: outros jogadores não veem seu reino',
    gift: 'Presentear', giftT: 'Um presente para o reino',

 e_day_limit: 'Limite diário de presentes atingido', e_gifts_off: 'Os presentes estão desativados por enquanto', e_any: 'Algo deu errado, tente de novo',
  },
  tr: {
    tabLikes: "Beğeni", likesEmpty: "Henüz beğeni yok. Bir oyuncunun krallığını aç ve «Beğen»e dokun",
    giftD: "Oyun bakiyenden düşer ve oyuncuya hemen ulaşır. Geri alınamaz. Günde en fazla {n} GRAM.", giftBtn: "{n} GRAM hediye et", giftBal: "Hediye edebileceğin: {n} GRAM", giftNo: "Bu oyuncu henüz hediye alamıyor", giftOk: "Hediye gönderildi: {n} GRAM", giftErr: "Olmadı. GRAM düşülmedi, yeniden dene", giftNet: "Bağlantı yok. Yeniden dokun: iki kez düşmez", e_low_balance: "GRAM yetersiz. Bonus GRAM hediye edilemez", e_house_money: "Oyunlarda kazanılan, aynı tutarda yatırımdan sonra hediye edilebilir", e_blocked: "Hesabın için hediyeler kapalı, desteğe yaz",
    nowShown: 'Krallığın yeniden görünüyor',
    hint: 'Krallığını görmek için bir oyuncuya dokun', mine: 'Krallığım', how: 'Nasıl süslenir', back: 'Geri', kingdom: 'Krallık',
    loading: 'Kapılar açılıyor…', error: 'Krallık açılamadı', retry: 'Tekrar dene', hiddenT: 'Bu oyuncu krallığını gizledi',
    std: 'Oyuncu güncellemeden sonra henüz girmedi, eşyalar varsayılan yerlerinde', stdMine: 'Düzenin, ana ekranda birkaç saniye sonra burada görünecek',
    like: 'Beğen', unlike: 'Beğeniyi kaldır', likes: 'Beğeni', hide: 'Diğerlerinden gizle', show: 'Diğerlerine göster', isHidden: 'Gizli: diğer oyuncular krallığını görmüyor',
    gift: 'Hediye et', giftT: 'Krallığa hediye',

 e_day_limit: 'Günlük hediye sınırına ulaşıldı', e_gifts_off: 'Hediyeler şimdilik kapalı', e_any: 'Bir şeyler ters gitti, tekrar dene',
  },
  ar: {
    tabLikes: "الإعجابات", likesEmpty: "لا إعجابات بعد. افتح مملكة لاعب واضغط «أعجبني»",
    giftD: "تُخصم من رصيدك داخل اللعبة وتصل إلى اللاعب فورًا. لا يمكن التراجع. حتى {n} GRAM في اليوم.", giftBtn: "إهداء {n} GRAM", giftBal: "يمكنك إهداء: {n} GRAM", giftNo: "لا يمكن لهذا اللاعب استلام الهدايا بعد", giftOk: "أُرسلت الهدية: {n} GRAM", giftErr: "لم ينجح الأمر. لم يُخصم أي GRAM، حاول مرة أخرى", giftNet: "لا يوجد اتصال. اضغط مرة أخرى: لن يُخصم مرتين", e_low_balance: "رصيد GRAM غير كافٍ. لا يمكن إهداء GRAM المكافآت", e_house_money: "يمكن إهداء أرباح الألعاب بعد إيداع المبلغ نفسه", e_blocked: "الهدايا مغلقة لحسابك، راسل الدعم",
    nowShown: 'مملكتك ظاهرة للجميع من جديد',
    hint: 'اضغط على لاعب لرؤية مملكته', mine: 'مملكتي', how: 'كيف تزيّن', back: 'رجوع', kingdom: 'المملكة',
    loading: 'نفتح البوابات…', error: 'تعذّر فتح المملكة', retry: 'إعادة المحاولة', hiddenT: 'أخفى هذا اللاعب مملكته',
    std: 'لم يدخل اللاعب بعد التحديث، لذلك العناصر في أماكنها الافتراضية', stdMine: 'سيظهر ترتيبك هنا بعد ثوانٍ على الشاشة الرئيسية',
    like: 'أعجبني', unlike: 'إزالة الإعجاب', likes: 'الإعجابات', hide: 'إخفاء عن الآخرين', show: 'إظهار للآخرين', isHidden: 'مخفية: لا يرى اللاعبون الآخرون مملكتك',
    gift: 'إهداء', giftT: 'هدية للمملكة',

 e_day_limit: 'بلغت الحد اليومي للهدايا', e_gifts_off: 'الهدايا متوقفة حاليًا', e_any: 'حدث خطأ، حاول مرة أخرى',
  },
};
export function kingdomText(lang) {
  const d = T[lang] || T.en;
  return (k, v) => String(d[k] ?? T.en[k] ?? k).replace(/\{(\w+)\}/g, (m, n) => (v && v[n] != null ? v[n] : m));
}
export default T;
