// reader-plus.js —— 借鉴 Readest 的通用阅读增强内核
// 能力：简繁 1:1 互转（不破坏选区偏移）/ Bionic 仿生阅读 / 划词原地即译与查词浮窗 /
// 整书笔记导出 Obsidian Markdown 卡片 / 阅读时长与剩余时间估算 / 双书平行阅读分屏控制器
window.ReaderPlus = (() => {
  const STATS_KEY = 'myide-reading-stats:v1';

  // 严格 1 对 1 简繁常用高频字表（保证文本长度零变化，批注选区偏移不漂移）
  const SIMP =
    '万与专东丝丢两严丧个临为丽举义乌乐乔习乡书买乱争于亏云亚产亩亲亿仅从仑仓仪们价众优伙会伞伟传伤伦伪伫体余佣佩佳使例供依侠侣侦侧侨侬侯侵便促俄俊俏俐俗俘保信俩修俯俱仓个倍倒倔候借倦伦值倾假伟偏做停健偶偷偿傀傅傍储催傲傻像僚僧僵僻儒尽' +
    '儿允元兄充先光克免兑党兰关兴兹养兼兽内冈册再写军农冠冬冰冲决况冻净凄准凉凌减凑凛几凤凭凯凶凸凹出击函凿刀分切刊刑划列刘则刚创初删判刨利别刮到制刷券刹刺刻剂剃削前剑剔剖剥剧剩剪副割剽剿劝办务励劲劳势勋匀包匆化北匣匪汇匮区医十千升午半华协单卖南博卜占卢卫印危即却卷厂厅历厉压厌厕厢厦厨去县参又双发叔取受变叙叠口古另只叫召叮可台史右叶号司叹吃各合吉吊同名后吐向吓吗君吝吞吟否吧吨吩含听启吴吸吹吻吼呀呆呈告呐呕员呛呜呢周味呵呼命和咏咐咒咕咖咙咸咽哀品哄哇哈响哑哗哟哥哦哨哩哪哭哮哲哺哼唁唇唉唐唤唬售唯唱唾啃商啊问启哑啪啡啤啥啦啪喂善喇喉喊喘喜喝喧喻丧吃单喳喵喷吨吨嘘嘱噪器喷吨严嚼囊' +
    '四回因团园困围固国图圆圈土圣在地场坂均坊坏坐坑块坚坛坝坞坟坠坡坤坦坪坯垫垦垒垦垫墙增墨壁压坏垄壮声壳壶处备复夏夕外多夜够大天太夫央失头夷夸夹夺奇奈奉奋奖奥妆妇妈妥妨妹妻姆姐姑姓委姚姜威娃娄娇娘娜娱婴娶婆婉婚媒媚媳嫁嫌嫩子孔孕字存孙学孤孩宁它宇守安宋完宏宗官宙定宛宜宝实宠审客宣室宪宫宰害宴宵家容宽宾宿寂寄密富寒寓寝察寡实宁审写宽宠宝将专尊寻导寿对导小少尔尘尚尝尤尧就尸尺尼尽尾局层居屈届屋屎屏屑展属屠屡履山岁岂岗岛岩岭岳岸峡峰峻崇崎崖崩崭嵌岭巍川州巡工左巧巨巩巫差己已巴巷币市布帅师希帐帕帖帘帝带帧席帮常帽幅幕干平年并幸干幻幼幽广庄庆庇床序库应底店庙庚府庞废度座庭庵庶康庸廉廊廓廖厂延建开弃弄弊式引弗弘弛弟张弥弦弧弯弱弹强归当录彦彩彬彭彰影役彻彼往征径待很律徐徒得徘徊御复循微德徽心必忆忌忍志忘忙忠忧快忱念忽怀态怂怒怕怖怜思怠急性别总恋恳恶恼悄悦悉悔悟悠患悬悯悲闷悼情惊惋惑惠惧惨惩惫惬惭惯惰想惹愁愈愉意愚感愧慈态慎慕慢慧慨慰庆忧虑凭宪忆懂懈懊懒怀悬忏惧慑恋' +
    '戈戏成我戒战截戳户房所扁扇手才扎扑扒打扔托扛扣执扩扫扬扭扮扯扰扳扶批找承技抄把抑抓投抗折抚抛抠抢护报披抬抱抵抹抽押拐拒拔拖拘拙招拜拟拥拦拧拨择括拭拯拱拳拷拼拾拿持挂指按挑挖挚挤挥挪振挺挽捂捆捉捍捕损捡换捣捧据捶捷掀掂扫授掉掌排掏掠探接控推掩措掷揉描提插揖握揣援揽搀搁搂搅搏搜搞搬搭携摄摆摇摊摔摘摧摩摸撑撒撕撞撤撩撬播撮撰撵撼擂操擎擒担据挤擦拟搁掷扩摆扰攀拢拦攘携摄攒摊' +
    '支收改攻放政故效敌敏救敕教敛敞敢散敦敬数敲整敷文斋斑斗料斜斤斥断斯新方施旁旅旋族旗无既日旦旧旨早旬旭旱时旺昂昆昌明昏易昔星映春昧昨昭是显晃晋晒晓晕晚晨普景晰晴晶智暂暑暖暗暂暮暴历旷曝曲更书曹曼曾替最会月有朋服朗望朝期木未末本术朱朴机朽杀杂权杆杉李杏材村杖杜束条来杨杭杯杰松板极构析枕林枚果枝枢枣枪枫架柏某染柔柜柠查柬柯柱柳柴标栈栋栏树栖样根格栽桃框案桌桐桑桓桔档桥桦桨桩梦梧梨梭梯械梳检棉棋棍棒棕棚森棱棵棺椅植椎椒椭椰杨枫楚楞业极楷楼概榆榄榈榜榨榕荣榴榻稿构枪槐杠槛槽樊樟模横樱橘橙机橡橱檀档检檐檩欢欣欧欲欺款歇歉歌叹止正此步武歧歪岁历归歹死歼残殇殒殓殡段杀壳毁母每毒比毕毗毛毡毫氏民气氢氧氮氯水永汁求汇汉汗汝江池污汤汪汹汽沃沈沉沐沙沛沟没沧沥沦沪沫沮河沸油治沼沿况泉泊泌法泛泡波泣泥注泪泰泳泻泼泽洁洋洒洗洛洞津洪洲活洼洽派流浅浆浇浊测济浑浓浙浚浦浩浪浮浴海浸涂消涉涌涎涛涝涟涡涣涤润涧涨涩涯液涵涸淀淋淑淘淡淤净淫淬淮深淳混淹添清渊渍渐渔渗渠渡渣渤温测港游渺湃湖湘湛湾湿溃溅溉源溜沟溢溪溯溶溺灭滇滋滑滞满滤滥滨滩滴滚满漂漆漏演漠汉漫漱涨渐漾演滚满滤滥滦滨滩滴漂漆漏演漠漫漱浆泼洁潘潜潞润潭潮澄澈澎澜澡泽澳激浊浓湿泞济涛滥滨阔溅滤瀑濒滤潇瀛灌洒滩湾' +
    '火灭灯灰灵灶灼灾灿炉炊炎炒炕炙炫炬炭炮炯炳炸点炼炽烁烂烈烘烙烛烟烤烦烧热烯烹烽焊焕焖焙焚焦焰然煌煎煞煤照煮煽熄熊熏熔熙熟熨熬热燃灯炖烧燕燥灿烛燮爆炉烂爪爬爱爵父爷爸爽片版牌牙牛牡牢牧物牲牵特牺犀犬犯状犹狂狐狗狠独狭狮狱狼猎猛猜猪猫献猴犹猾猿狱狮奖独获猎兽献玄率玉王玛玩玫环现玲玻珊珍珠班现球理琉琐琢琴琵琶琼瑞瑟瑰瑶璃壁环玺琼瓜瓦瓶瓷甄甘甚生甥用甩田由甲申电男甸画畅界畏畔留畜略番画异当疆畴疏疑疗疙疚疟疡疯疲劳瘟瘤瘦瘪瘫瘾癣癫癸登白百皂的皆皇皓皖皑皮皱皿盂盆盈益盏盐监盒盔盖盗盘盛盟尽监盘卢目盲直相盾省眉看真眠眼着睁睡督睦睫睬睹瞄瞅瞎瞒瞩瞻矛矜矢知矩矫短矮石矿码砂砌砍研砖砚泵破砸砾础硅硕硝硫硬确硼碑碎碗碘碟碧碰碱碳碾磁磅磨磷礁示礼社祈祖祝神祥票祭禁禄禅福祸御禧禅礼禽禾秀私秋种科秒秘租秤秦秧秩积称移秽稀程稍税稚稠稳稻稼稽稿谷穆积颖穗稳获秽穴究穷空穿突窃窄窈窑窒窗窝窟窥窦窜窍立竖站竞竟章童竭端竹竿笑笔笛符笨第笺笼等筋筑筒答策筛筝筹签简算管箭箱篇篮篱篷簇篮筹籍签筹米类粉粒粗粘粟粤粥粪粮粹精糊糕糖糟糠系纠红纤约级纪纫纬纯纱纲纳纵纶纷纸纹纺纽线练组绅细织终绊绍绎经绑绒结绕绘给绚绛络绝绞统绢绣继绩绪续绮绯绰绳维绵绷绸综绽绿缀缄缅缆缉缎缓缔缕编缘缚缝缠缩缴纤纱红纲纵纶纹纳纸纽线练组绅细织终绊绍绎经绑绒结绕绘给绚绛络绝绞统绢绣继绩绪续绮绯绰绳维绵绷绸综绽绿缀缄缅缆缉缎缓缔缕编缘缚缝缠缩缴' +
    '缶缸缺罐网罗罚罢罩罪置署羊美羞群羡义羽翁翅翔翘翠翻翼耀老考者而耍耐耕耗耘耳耶耻耽职联聘聚聪声耸听肃肆肉肌肋肖肚肝肠股肢肤肥肩肯育肺肾肿胀胁胃胆背胎胖脉脊脏脑脓脚脱脸腊腐腕腥腮腰腹腾腿臂臆臃脏臣自臭至致臼舅舆舌舍舒舞舟航般舰舱良艰色艳艺节芋芦苇苍苏苑苔苗苟若苦英苹茂范茄茅茎茧茶草荒荡荣荤药荷莉庄莎莓莫莱莲获莹莺莽菇菊菌菜菩华菱菲萃萄萌萍萎萝萤营萧萨落著葛葡董葬葱葵蒋蒙蒜蒸蓄蓉盖蓝蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蕴蕾薄薇薪藏藉艺藤药藩藻蘑芦苏蕴苹兰萝虎虏虐虑虔虚虞虫虹虽虾蚀蚁蚂蚊蚕蚜蚝蛙蛛蛮蛰蜕蜗蜡蝇蝉蟹蚁蝇虫血行衍街衡衣补表衫衰衷袋袍袖被袭袱裁裂装裕补裤裙裸裹褐褒褪襟袭西要覆见观规觅视览觉览角解触言订讣计认讥讨让训议讯记讲讳讴讶许讹论讼讽设访诀证评诅识诈诉诊词诏译诒诗诚话诞询诣试诗诘诙诚诛话诞诟诠诡询诣诤该详诧诨诩诫诬语误诱诲说诵请诸诺读诽课谁调谅谈谊谋谍谎谐谒谓谚谜谢谣谤谦讲谢谣谟谨谬谭谱谴谷豆岂丰艳象豪貌贝贞负贡财责贤败账货质贩贪贫贬购贮贯贱贴贵贷贸费贺贼贾贿赁赂赃资赊赋赌赎赏赐赔赖赘赚赛赞赠赡赢赤赫走赴赶起趁超越趋趟足跃跋跌跑距跟跨跪路跳踏踩踪蹲躁身躯躲躺车轧轨轩转轮软轰轻载轿较辅辆辈辉辑输辕辖辙辛辞辩辣辨辫辱边辽达迁过迈迎运近返还这进远违连迟追退送适逃逆选逊透逐递途逗通逛逝速造逢连逮进逸逻逼逾遁遂遇遍道遗遭遮遵迁选遗辽迈还邑邓邦邪邮邱邻郁郊郎郑部郭都鄂鄙乡酉酌配酒醉醋醒采释里重野量金针钉釜鉴针钓钏钗钙钝钞钟钠钢钥钦钧钩钮钱钳钻钾铁铃铅铆钵钩铬银铜铭铲铰链销锁锅锋锌锐错锚锡锤锦锭键锯锰错钱锦锡错锣锤锥锦锭键锯锹锻镀镁镇镊镜链铲铿镖钟铁铃铎铜铝铭铲链销锁锅锋锐错锚锡锤锦锭键锯锰锻镀镇镜长门闪闭问闯闰闲间闷闸闹闻阀阁阅阉阎阐阔队阳阴阵阶阻阿附际陆陈陋陌降限陕陛院除险陪陵陶陷陆阳阴阵阶阻阿附际陆陈陋陌降限陕陛院除险陪陵陶陷隐隔隙障隶难雏雕雨雪雯雳零雷雾需震霉霍霜霞露霸霹青靖静非靠面革鞋鞍鞘韦韧韩音韵页顶项顺须顽顾顿颁颂预颅领颇颈颊频颓颖颗题额颜愿颠类顾颤显风飒飓飘飞食饥饭饮饰饱饲饵饶饺饼饿馁馅馆馈馋馏馒首香马驭驯驰驱驳驴驶驷驸驹驻驼驾驿骂骄骆骇验骏骑骗骚骤骨髓高鬓鬼魁魂魄魅魔鱼鲁鲜鲤鲸鳄鸟鸡鸣鸥鸦鸭鸯鸳鸵鸿鸽鹅鹊鹏鹤鹰鹿麦麻黄黎黑默黛鼎鼓鼠鼻齐齿龄龙龟';
  const TRAD =
    '萬與專東絲丟兩嚴喪個臨為麗舉義烏樂喬習鄉書買亂爭於虧雲亞產畝親億僅從侖倉儀們價眾優夥會傘偉傳傷倫偽佇體餘傭佩佳使例供依俠侶偵側僑儂侯侵便促俄俊俏俐俗俘保信倆修俯俱倉個倍倒倔候借倦倫值傾假偉偏做停健偶偷償傀傅傍儲催傲傻像僚僧僵僻儒盡' +
    '兒允元兄充先光克免兌黨蘭關興茲養兼獸內岡冊再寫軍農冠冬冰沖決況凍淨淒準涼凌減湊凜幾鳳憑凱凶凸凹出擊函鑿刀分切刊刑劃列劉則剛創初刪判刨利別刮到制刷券剎刺刻劑剃削前劍剔剖剝劇剩剪副割剽勦勸辦務勵勁勞勢勳勻包匆化北匣匪匯匱區醫十千升午半華協單賣南博卜占盧衛印危即卻卷廠廳歷厲壓厭廁廂廈廚去縣參又雙發叔取受變敘疊口古另只叫召叮可臺史右葉號司嘆吃各合吉吊同名後吐向嚇嗎君吝吞吟否吧噸吩含聽啟吳吸吹吻吼呀呆呈告吶嘔員嗆嗚呢周味呵呼命和詠咐咒咕咖嚨鹹咽哀品哄哇哈響啞嘩喲哥哦哨哩哪哭哮哲哺哼唁唇唉唐喚唬售唯唱唾啃商啊問啟啞啪啡啤啥啦啪餵善喇喉喊喘喜喝喧喻喪吃單喳喵噴噸噸噓囑噪器噴噸嚴嚼囊' +
    '四回因團園困圍固國圖圓圈土聖在地場阪均坊壞坐坑塊堅壇壩塢墳墜坡坤坦坪坯墊墾壘墾墊牆增墨壁壓壞壟壯聲殼壺處備復夏夕外多夜夠大天太夫央失頭夷誇夾奪奇奈奉奮獎奧妝婦媽妥妨妹妻姆姐姑姓委姚姜威娃婁嬌娘娜娛嬰娶婆婉婚媒媚媳嫁嫌嫩子孔孕字存孫學孤孩寧它宇守安宋完宏宗官宙定宛宜寶實寵審客宣室憲宮宰害宴宵家容寬賓宿寂寄密富寒寓寢察寡實寧審寫寬寵寶將專尊尋導壽對導小少爾塵尚嘗尤堯就屍尺尼盡尾局層居屈屆屋屎屏屑展屬屠屢履山歲豈崗島岩嶺岳岸峽峰峻崇崎崖崩嶄嵌嶺巍川州巡工左巧巨鞏巫差己已巴巷幣市布帥師希帳帕帖簾帝帶幀席幫常帽幅幕干平年並幸干幻幼幽廣莊慶庇床序庫應底店廟庚府龐廢度座庭庵庶康庸廉廊廓廖廠延建開棄弄弊式引弗弘弛弟張彌弦弧彎弱彈強歸當錄彥彩彬彭彰影役徹彼往征徑待很律徐徒得徘徊御復循微德徽心必憶忌忍志忘忙忠憂快忱念忽懷態慫怒怕怖憐思怠急性別總戀懇惡惱悄悅悉悔悟悠患懸憫悲悶悼情驚惋惑惠懼慘懲憊愜慚慣惰想惹愁愈愉意愚感愧慈態慎慕慢慧慨慰慶憂慮憑憲憶懂懈懊懶懷懸懺懼懾戀' +
    '戈戲成我戒戰截戳戶房所扁扇手才扎撲扒打扔托扛扣執擴掃揚扭扮扯擾扳扶批找承技抄把抑抓投抗折撫拋摳搶護報披抬抱抵抹抽押拐拒拔拖拘拙招拜擬擁攔擰撥擇括拭拯拱拳拷拼拾拿持掛指按挑挖摯擠揮挪振挺挽捂捆捉捍捕損撿換搗捧據捶捷掀掂掃授掉掌排掏掠探接控推掩措擲揉描提插揖握揣援攬攙擱摟攪搏搜搞搬搭攜攝擺搖攤摔摘摧摩摸撐撒撕撞撤撩撬播撮撰攆撼擂操擎擒擔據擠擦擬擱擲擴擺擾攀攏攔攘攜攝攢攤' +
    '支收改攻放政故效敵敏救敕教斂敞敢散敦敬數敲整敷文齋斑鬥料斜斤斥斷斯新方施旁旅旋族旗無既日旦舊旨早旬旭旱時旺昂昆昌明昏易昔星映春昧昨昭是顯晃晉曬曉暈晚晨普景晰晴晶智暫暑暖暗暫暮暴曆曠曝曲更書曹曼曾替最會月有朋服朗望朝期木未末本術朱樸機朽殺雜權杆杉李杏材村杖杜束條來楊杭杯傑松板極構析枕林枚果枝樞棗槍楓架柏某染柔櫃檸查柬柯柱柳柴標棧棟欄樹棲樣根格栽桃框案桌桐桑桓桔檔橋樺槳樁夢梧梨梭梯械梳檢棉棋棍棒棕棚森稜棵棺椅植椎椒橢椰楊楓楚楞業極楷樓概榆欖櫚榜榨榕榮榴榻稿構槍槐槓檻槽樊樟模橫櫻橘橙機橡櫥檀檔檢檐檁歡欣歐欲欺款歇歉歌嘆止正此步武歧歪歲歷歸歹死殲殘殤殞殮殯段殺殼毀母每毒比畢毗毛氈毫氏民氣氫氧氮氯水永汁求匯漢汗汝江池污湯汪洶汽沃沈沉沐沙沛溝沒滄瀝淪滬沫沮河沸油治沼沿況泉泊泌法泛泡波泣泥注淚泰泳瀉潑澤潔洋灑洗洛洞津洪洲活窪洽派流淺漿澆濁測濟渾濃浙浚浦浩浪浮浴海浸塗消涉涌涎濤澇漣渦渙滌潤澗漲澀涯液涵涸淀淋淑淘淡淤淨淫淬淮深淳混淹添清淵漬漸漁滲渠渡渣渤溫測港遊渺湃湖湘湛灣濕潰濺溉源溜溝溢溪溯溶溺滅滇滋滑滯滿濾濫濱灘滴滾滿漂漆漏演漠漢漫漱漲漸漾演滾滿濾濫灤濱灘滴漂漆漏演漠漫漱漿潑潔潘潛潞潤潭潮澄澈澎瀾澡澤澳激濁濃濕濘濟濤濫濱闊濺濾瀑瀕濾瀟瀛灌灑灘灣' +
    '火滅燈灰靈灶灼災燦爐炊炎炒炕炙炫炬炭炮炯炳炸點煉熾爍爛烈烘烙燭煙烤煩燒熱烯烹烽焊煥燜焙焚焦焰然煌煎煞煤照煮煽熄熊熏熔熙熟熨熬熱燃燈燉燒燕燥燦燭燮爆爐爛爪爬愛爵父爺爸爽片版牌牙牛牡牢牧物牲牽特犧犀犬犯狀猶狂狐狗狠獨狹獅獄狼獵猛猜豬貓獻猴猶猾猿獄獅獎獨獲獵獸獻玄率玉王瑪玩玫環現玲玻珊珍珠班現球理琉瑣琢琴琵琶瓊瑞瑟瑰瑤璃壁環璽瓊瓜瓦瓶瓷甄甘甚生甥用甩田由甲申電男甸畫暢界畏畔留畜略番畫異當疆疇疏疑療疙疚瘧瘍瘋疲勞瘟瘤瘦癟癱癮癬癲癸登白百皂的皆皇皓皖皚皮皺皿盂盆盈益盞鹽監盒盔蓋盜盤盛盟盡監盤盧目盲直相盾省眉看真眠眼著睜睡督睦睫睬睹瞄瞅瞎瞞矚瞻矛矜矢知矩矯短矮石礦碼砂砌砍研磚硯泵破砸礫礎硅碩硝硫硬確硼碑碎碗碘碟碧碰鹼碳碾磁磅磨磷礁示禮社祈祖祝神祥票祭禁祿禪福禍御禧禪禮禽禾秀私秋種科秒秘租秤秦秧秩積稱移穢稀程稍稅稚稠穩稻稼稽稿穀穆積穎穗穩獲穢穴究窮空穿突竊窄窈窯窒窗窩窟窺竇竄竅立豎站競竟章童竭端竹竿笑筆笛符笨第箋籠等筋築筒答策篩箏籌簽簡算管箭箱篇籃籬篷簇籃籌籍簽籌米類粉粒粗粘粟粵粥糞糧粹精糊糕糖糟糠系糾紅纖約級紀紉緯純紗綱納縱綸紛紙紋紡紐線練組紳細織終絆紹繹經綁絨結繞繪給絢絳絡絕絞統絹繡繼績緒續綺緋綽繩維綿繃綢綜綻綠綴緘緬纜緝緞緩締縷編緣縛縫纏縮繳纖紗紅綱縱綸紋納紙紐線練組紳細織終絆紹繹經綁絨結繞繪給絢絳絡絕絞統絹繡繼績緒續綺緋綽繩維綿繃綢綜綻綠綴緘緬纜緝緞緩締縷編緣縛縫纏縮繳' +
    '缶缸缺罐網羅罰罷罩罪置署羊美羞群羨義羽翁翅翔翹翠翻翼耀老考者而耍耐耕耗耘耳耶恥耽職聯聘聚聰聲聳聽肅肆肉肌肋肖肚肝腸股肢膚肥肩肯育肺腎腫脹脅胃膽背胎胖脈脊臟腦膿腳脫臉臘腐腕腥腮腰腹騰腿臂臆臃臟臣自臭至致臼舅輿舌舍舒舞舟航般艦艙良艱色豔藝節芋蘆葦蒼蘇苑苔苗苟若苦英蘋茂範茄茅莖繭茶草荒蕩榮葷藥荷莉莊莎莓莫萊蓮獲瑩鶯莽菇菊菌菜菩華菱菲萃萄萌萍萎蘿螢營蕭薩落著葛葡董葬蔥葵蔣蒙蒜蒸蓄蓉蓋藍蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蘊蕾薄薇薪藏藉藝藤藥藩藻蘑蘆蘇蘊蘋蘭蘿虎虜虐慮虔虛虞蟲虹雖蝦蝕蟻螞蚊蠶蚜蠔蛙蛛蠻蟄蛻蝸蠟蠅蟬蟹蟻蠅蟲血行衍街衡衣補表衫衰衷袋袍袖被襲袱裁裂裝裕補褲裙裸裹褐褒褪襟襲西要覆見觀規覓視覽覺覽角解觸言訂訃計認譏討讓訓議訊記講諱謳訝許訛論訟諷設訪訣證評詛識詐訴診詞詔譯詒詩誠話誕詢詣試詩詰詼誠誅話誕詬詮詭詢詣諍該詳詫諢詡誡誣語誤誘誨說誦請諸諾讀誹課誰調諒談誼謀諜謊諧謁謂諺謎謝謠謗謙講謝謠謨謹謬譚譜譴谷豆豈豐豔象豪貌貝貞負貢財責賢敗賬貨質販貪貧貶購貯貫賤貼貴貸貿費賀賊賈賄賃賂贓資賒賦賭贖賞賜賠賴贅賺賽讚贈贍贏赤赫走赴趕起趁超越趨趟足躍跋跌跑距跟跨跪路跳踏踩蹤蹲躁身軀躲躺車軋軌軒轉輪軟轟輕載轎較輔輛輩輝輯輸轅轄轍辛辭辯辣辨辮辱邊遼達遷過邁迎運近返還這進遠違連遲追退送適逃逆選遜透逐遞途逗通逛逝速造逢連逮進逸邏逼逾遁遂遇遍道遺遭遮遵遷選遺遼邁還邑鄧邦邪郵邱鄰郁郊郎鄭部郭都鄂鄙鄉酉酌配酒醉醋醒采釋里重野量金針釘釜鑒針釣釧釵鈣鈍鈔鐘鈉鋼鑰欽鈞鉤鈕錢鉗鑽鉀鐵鈴鉛鉚鉢鉤鉻銀銅銘鏟鉸鏈銷鎖鍋鋒鋅銳錯錨錫錘錦錠鍵鋸錳錯錢錦錫錯鑼錘錐錦錠鍵鋸鍬鍛鍍鎂鎮鑷鏡鏈鏟鏗鏢鐘鐵鈴鐸銅鋁銘鏟鏈銷鎖鍋鋒銳錯錨錫錘錦錠鍵鋸錳鍛鍍鎮鏡長門閃閉問闖閏閑間悶閘鬧聞閥閣閱閹閻闡闊隊陽陰陣階阻阿附際陸陳陋陌降限陝陛院除險陪陵陶陷陸陽陰陣階阻阿附際陸陳陋陌降限陝陛院除險陪陵陶陷隱隔隙障隸難雛雕雨雪雯靂零雷霧需震霉霍霜霞露霸霹青靖靜非靠面革鞋鞍鞘韋韌韓音韻頁頂項順須頑顧頓頒頌預顱領頗頸頰頻頹穎顆題額顏願顛類顧顫顯風颯颶飄飛食饑飯飲飾飽飼餌饒餃餅餓餒餡館饋饞餾饅首香馬馭馴馳驅駁驢駛駟駙駒駐駝駕驛罵驕駱駭驗駿騎騙騷驟骨髓高鬢鬼魁魂魄魅魔魚魯鮮鯉鯨鱷鳥雞鳴鷗鴉鴨鴦鴛鴕鴻鴿鵝鵲鵬鶴鷹鹿麥麻黃黎黑默黛鼎鼓鼠鼻齊齒齡龍龜';

  const s2tMap = new Map();
  const t2sMap = new Map();
  {
    const sa = [...SIMP];
    const ta = [...TRAD];
    const len = Math.min(sa.length, ta.length);
    for (let i = 0; i < len; i++) {
      if (sa[i] !== ta[i]) {
        if (!s2tMap.has(sa[i])) s2tMap.set(sa[i], ta[i]);
        if (!t2sMap.has(ta[i])) t2sMap.set(ta[i], sa[i]);
      }
    }
  }

  function convertScript(text, mode) {
    const raw = String(text ?? '');
    if (!raw || mode === 'off' || !mode) return raw;
    const map = mode === 's2t' ? s2tMap : mode === 't2s' ? t2sMap : null;
    if (!map) return raw;
    let out = '';
    for (const ch of raw) out += map.get(ch) || ch;
    return out;
  }

  function buildBionicFragment(doc, text) {
    const frag = doc.createDocumentFragment();
    const re = /[A-Za-z]{2,}/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
      const word = m[0];
      const lead = word.length <= 3 ? 1 : Math.min(word.length - 1, Math.ceil(word.length * 0.45));
      const b = doc.createElement('b');
      b.className = 'rp-bionic';
      b.textContent = word.slice(0, lead);
      frag.appendChild(b);
      frag.appendChild(doc.createTextNode(word.slice(lead)));
      last = m.index + word.length;
    }
    if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
    return frag;
  }

  /**
   * 无损应用简繁互转与 Bionic 仿生阅读（严格保长且保留 <code>/<strong>/<em> 富文本，跳过代码块）
   */
  function applyArticleTransforms(articleEl, { scriptMode = 'off', bionic = false } = {}) {
    if (!articleEl) return;
    const doc = articleEl.ownerDocument || document;
    const targets = articleEl.querySelectorAll('p, h1, h2, h3, h4, blockquote');
    if (scriptMode === 'off' && !bionic) {
      for (const el of targets) {
        if (el.dataset.rpRawHtml !== undefined) {
          el.innerHTML = el.dataset.rpRawHtml;
          delete el.dataset.rpRawHtml;
        }
      }
      return;
    }
    const NodeFilterRef = doc.defaultView?.NodeFilter || (typeof NodeFilter !== 'undefined' ? NodeFilter : { SHOW_TEXT: 4 });
    for (const el of targets) {
      if (el.dataset.rpRawHtml === undefined) el.dataset.rpRawHtml = el.innerHTML;
      else el.innerHTML = el.dataset.rpRawHtml;
      const textNodes = [];
      const walker = doc.createTreeWalker(el, NodeFilterRef.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue) continue;
        if (node.parentElement?.closest('code, pre')) continue;
        textNodes.push(node);
      }
      for (const tn of textNodes) {
        const transformed = convertScript(tn.nodeValue, scriptMode);
        if (bionic && /[A-Za-z]{2,}/.test(transformed)) {
          tn.replaceWith(buildBionicFragment(doc, transformed));
        } else if (transformed !== tn.nodeValue) {
          tn.nodeValue = transformed;
        }
      }
    }
  }

  // ---------- PDF 首页真实封面缩略图自动提取（串行队列 + 内存缓存） ----------
  const pdfCoverCache = new Map();
  const pdfCoverPending = new Map();
  let pdfCoverQueue = Promise.resolve();

  const normPathKey = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();

  function getCachedPdfCover(filePath) {
    return pdfCoverCache.get(normPathKey(filePath)) || null;
  }

  function getPdfCoverThumb(filePath) {
    const key = normPathKey(filePath);
    if (!key) return Promise.resolve(null);
    if (pdfCoverCache.has(key)) return Promise.resolve(pdfCoverCache.get(key));
    if (pdfCoverPending.has(key)) return pdfCoverPending.get(key);
    const task = pdfCoverQueue.then(async () => {
      if (pdfCoverCache.has(key)) return pdfCoverCache.get(key);
      let docTask = null;
      let pdfDoc = null;
      try {
        const pdfjs = window.pdfjsLib || (await window.VendorLoader?.load?.('pdfjs'));
        if (!pdfjs?.getDocument) return null;
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';
        }
        let openOpts = null;
        const stat = await window.myIDE?.fs?.stat?.(filePath).catch(() => null);
        const totalSize = Number(stat?.size) || 0;
        if (totalSize > 4 * 1024 * 1024 && window.myIDE?.fs?.readRange && pdfjs.PDFDataRangeTransport) {
          class CoverRangeTransport extends pdfjs.PDFDataRangeTransport {
            constructor(len) { super(len, null); }
            requestDataRange(begin, end) {
              const length = Math.max(0, end - begin);
              window.myIDE.fs.readRange(filePath, begin, length).then((res) => {
                if (!res || res.error || !res.buffer) return;
                const chunk = res.buffer instanceof Uint8Array
                  ? res.buffer
                  : new Uint8Array(res.buffer.buffer || res.buffer, res.buffer.byteOffset || 0, res.buffer.byteLength ?? res.buffer.length);
                this.onDataRange(begin, chunk);
              }).catch(() => {});
            }
          }
          openOpts = { range: new CoverRangeTransport(totalSize), length: totalSize, rangeChunkSize: 65536 * 4 };
        } else if (window.myIDE?.fs?.readBuffer) {
          const res = await window.myIDE.fs.readBuffer(filePath);
          if (!res || res.error || !res.buffer) return null;
          const bytes = res.buffer instanceof Uint8Array
            ? res.buffer
            : new Uint8Array(res.buffer.buffer || res.buffer, res.buffer.byteOffset || 0, res.buffer.byteLength ?? res.buffer.length);
          openOpts = { data: bytes };
        } else {
          return null;
        }
        docTask = pdfjs.getDocument({
          ...openOpts,
          cMapUrl: './vendor/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: './vendor/pdfjs/standard_fonts/',
          disableAutoFetch: true,
          disableStream: true,
          isEvalSupported: false,
          useSystemFonts: true,
        });
        pdfDoc = await docTask.promise;
        const page = await pdfDoc.getPage(1);
        const rawVp = page.getViewport({ scale: 1 });
        const targetW = 240;
        const scale = Math.max(0.15, Math.min(1.2, targetW / Math.max(1, rawVp.width)));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return null;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        canvas.width = 0;
        canvas.height = 0;
        if (dataUrl && dataUrl.length > 100) {
          pdfCoverCache.set(key, dataUrl);
          return dataUrl;
        }
        return null;
      } catch {
        return null;
      } finally {
        try { await pdfDoc?.destroy?.(); } catch {}
        try { docTask?.destroy?.(); } catch {}
        pdfCoverPending.delete(key);
      }
    });
    pdfCoverQueue = task.catch(() => null);
    pdfCoverPending.set(key, task);
    return task;
  }

  // ---------- 阅读时长轻量统计与剩余时间估算 ----------
  function loadStats() {
    try {
      const raw = JSON.parse(localStorage.getItem(STATS_KEY) || 'null');
      if (raw && typeof raw === 'object') return raw;
    } catch {}
    return { books: {}, daily: {} };
  }

  function saveStats(st) {
    try { localStorage.setItem(STATS_KEY, JSON.stringify(st)); } catch {}
  }

  function recordReadingTick(bookKey, deltaSec = 15) {
    if (!bookKey || !Number.isFinite(deltaSec) || deltaSec <= 0) return;
    const st = loadStats();
    const k = String(bookKey).replace(/\\/g, '/').toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    st.books[k] = (Number(st.books[k]) || 0) + deltaSec;
    st.daily[today] = (Number(st.daily[today]) || 0) + deltaSec;
    saveStats(st);
  }

  function estimateRemainingText(currentIndex, total, kind = 'text', bookKey = '') {
    if (!Number.isFinite(total) || total <= 0) return '';
    const remain = Math.max(0, total - 1 - Math.max(0, currentIndex || 0));
    if (remain === 0) return '已至末尾';
    const defaultMinPerUnit = kind === 'pdf' ? 1.8 : kind === 'comic' ? 0.35 : 5.5;
    let minPerUnit = defaultMinPerUnit;
    if (bookKey && currentIndex > 2) {
      const sec = Number(loadStats().books[String(bookKey).replace(/\\/g, '/').toLowerCase()]) || 0;
      if (sec >= 120) {
        const measured = (sec / 60) / Math.max(1, currentIndex);
        if (measured >= 0.15 && measured <= 25) {
          minPerUnit = measured * 0.65 + defaultMinPerUnit * 0.35;
        }
      }
    }
    const mins = Math.max(1, Math.round(remain * minPerUnit));
    if (mins < 60) return `约剩 ${mins} 分钟`;
    const hrs = (mins / 60).toFixed(1).replace(/\.0$/, '');
    return `约剩 ${hrs} 小时`;
  }

  // ---------- 整书笔记导出 Obsidian Markdown 卡片 ----------
  const COLOR_LABELS = { yellow: '黄色', green: '绿色', blue: '蓝色', pink: '粉色' };
  const STYLE_LABELS = { highlight: '高亮', underline: '下划线', squiggly: '波浪线' };

  function buildObsidianMarkdown(bookMeta = {}, notes = []) {
    const title = String(bookMeta.title || '未命名书籍').trim();
    const author = String(bookMeta.author || '').trim();
    const format = String(bookMeta.format || bookMeta.kind || '').toUpperCase();
    const now = new Date();
    const iso = now.toISOString().slice(0, 16).replace('T', ' ');
    const lines = [
      '---',
      `title: "${title.replace(/"/g, '\\"')}"`,
      ...(author ? [`author: "${author.replace(/"/g, '\\"')}"`] : []),
      ...(format ? [`format: ${format}`] : []),
      `exported: "${iso}"`,
      `total_notes: ${notes.length}`,
      'tags: [reading-notes, kirakira]',
      '---',
      '',
      `# 《${title}》读书笔记与摘录`,
      '',
      `> 共 **${notes.length}** 条记录 · 导出于 ${iso}`,
      '',
    ];

    const grouped = new Map();
    const sorted = [...notes].sort((a, b) =>
      (a.source?.index ?? 0) - (b.source?.index ?? 0) || (a.created || 0) - (b.created || 0)
    );
    for (const n of sorted) {
      const ch = n.source?.chapterTitle || `第 ${(n.source?.index ?? 0) + 1} 节`;
      if (!grouped.has(ch)) grouped.set(ch, []);
      grouped.get(ch).push(n);
    }

    for (const [chapter, list] of grouped) {
      lines.push(`## ${chapter}`, '');
      for (const n of list) {
        const badges = [];
        if (n.kind === 'summary') badges.push('章节总结');
        else if (n.source?.areaImage) badges.push('图摘');
        else if (n.quote) badges.push('摘录');
        else badges.push('笔记');
        if (n.style && STYLE_LABELS[n.style]) badges.push(STYLE_LABELS[n.style]);
        if (n.color && COLOR_LABELS[n.color]) badges.push(COLOR_LABELS[n.color]);
        const head = n.title ? `### ${n.title} (${badges.join(' · ')})` : `### ${badges.join(' · ')}`;
        lines.push(head);
        if (n.quote) {
          lines.push('> [!quote]');
          for (const ql of String(n.quote).split(/\r?\n/)) lines.push('> ' + ql);
          lines.push('');
        }
        if (n.source?.areaImage) {
          lines.push(`![区域摘录](${n.source.areaImage})`, '');
        }
        if (n.body) {
          lines.push(String(n.body).trim(), '');
        }
        const ts = n.updated || n.created;
        if (ts) {
          lines.push(`*记录于 ${new Date(ts).toLocaleString()}*`, '');
        }
      }
    }
    return lines.join('\n');
  }

  async function exportNotesMarkdown(bookMeta, notes) {
    if (!Array.isArray(notes) || !notes.length) {
      window.MI?.toast?.('当前书籍暂无可导出的笔记或摘录', 'err');
      return { ok: false, empty: true };
    }
    const md = buildObsidianMarkdown(bookMeta, notes);
    const safeName = String(bookMeta?.title || 'reading-notes')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 60) + '-读书笔记.md';
    if (window.myIDE?.fs?.pickSave && window.myIDE?.fs?.writeFile) {
      const dest = await window.myIDE.fs.pickSave('导出 Obsidian Markdown 笔记', safeName, [
        { name: 'Markdown', extensions: ['md'] },
      ]);
      if (!dest) return { ok: false, cancelled: true };
      const res = await window.myIDE.fs.writeFile(dest, md, 'utf8');
      if (res?.error) {
        window.MI?.toast?.('导出失败：' + res.error, 'err');
        return { ok: false, error: res.error };
      }
      window.MI?.toast?.('已导出 Obsidian Markdown 笔记');
      return { ok: true, path: dest, content: md };
    }
    if (window.myIDE?.clip?.copy) {
      await window.myIDE.clip.copy(md);
      window.MI?.toast?.('已复制 Obsidian Markdown 笔记到剪贴板');
      return { ok: true, copied: true, content: md };
    }
    return { ok: true, content: md };
  }

  // ---------- 划词原地即译 & 查词浮窗 ----------
  let activeTrPop = null;
  let activeTrCleanup = null;

  function closeInlineTranslate() {
    if (activeTrCleanup) { try { activeTrCleanup(); } catch {} activeTrCleanup = null; }
    if (activeTrPop) { try { activeTrPop.remove(); } catch {} activeTrPop = null; }
  }

  function showInlineTranslate({ anchorEl, clientX, clientY, text, bookTitle = '', chapterTitle = '', onSaveNote, onAskAi }) {
    closeInlineTranslate();
    const raw = String(text || '').trim();
    if (!raw || !anchorEl) return null;

    const pop = document.createElement('div');
    pop.className = 'rp-translate-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '划词原地即译与查词');

    let mode = raw.length <= 28 && !/[。！？\n]/.test(raw) ? 'dict' : 'translate';
    let targetLang = /[\u4e00-\u9fff]/.test(raw) ? '英文' : '中文';
    let lastResult = '';
    let reqSeq = 0;

    pop.innerHTML = `
      <div class="rp-tr-head">
        <div class="rp-tr-tabs">
          <button type="button" class="rp-tr-tab" data-tr-mode="translate">即译</button>
          <button type="button" class="rp-tr-tab" data-tr-mode="dict">词典释义</button>
        </div>
        <select class="rp-tr-lang" aria-label="目标语言">
          <option value="中文">译为中文</option>
          <option value="英文">译为英文</option>
          <option value="日文">译为日文</option>
        </select>
        <button type="button" class="rp-tr-close" aria-label="关闭">✕</button>
      </div>
      <div class="rp-tr-src"></div>
      <div class="rp-tr-body">正在查询…</div>
      <div class="rp-tr-foot">
        <button type="button" class="rp-tr-btn" data-tr-copy disabled>复制</button>
        <button type="button" class="rp-tr-btn" data-tr-save disabled>存入笔记</button>
        <button type="button" class="rp-tr-btn accent" data-tr-ai>✦ 右侧 AI 深问</button>
      </div>
    `;
    pop.querySelector('.rp-tr-src').textContent = raw.slice(0, 400);
    const langSel = pop.querySelector('.rp-tr-lang');
    langSel.value = targetLang;
    const bodyEl = pop.querySelector('.rp-tr-body');
    const copyBtn = pop.querySelector('[data-tr-copy]');
    const saveBtn = pop.querySelector('[data-tr-save]');
    const aiBtn = pop.querySelector('[data-tr-ai]');
    if (!onSaveNote) saveBtn.hidden = true;

    const syncTabs = () => {
      pop.querySelectorAll('[data-tr-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.trMode === mode);
      });
    };

    const runQuery = async () => {
      syncTabs();
      const seq = ++reqSeq;
      lastResult = '';
      copyBtn.disabled = true;
      saveBtn.disabled = true;
      const cfg = window.Translate?.getConfig?.() || {};
      if (!cfg.baseUrl || !cfg.model || !window.myIDE?.llm?.chat) {
        bodyEl.textContent = '尚未配置「设置 → 翻译」模型，可前往配置，或直接点右下角「✦ 右侧 AI 深问」由当前 AI 立即翻译。';
        const cfgBtn = document.createElement('button');
        cfgBtn.type = 'button';
        cfgBtn.className = 'rp-tr-btn';
        cfgBtn.style.marginTop = '8px';
        cfgBtn.textContent = '打开翻译设置';
        cfgBtn.onclick = () => { closeInlineTranslate(); window.Settings?.open?.('translate'); };
        bodyEl.append(document.createElement('br'), cfgBtn);
        return;
      }
      bodyEl.textContent = mode === 'dict' ? '正在查词释义…' : `正在译为${targetLang}…`;
      const sysPrompt = mode === 'dict'
        ? `你是词典与百科助手。针对用户选中的词句，简洁输出：1) 音标/读音（如有） 2) 核心词性与释义（${targetLang}） 3) 一句简短例句或语境说明。控制在 160 字以内，不要寒暄。`
        : `你是阅读翻译引擎。将用户选中内容流畅准确地翻译为${targetLang}，只输出译文本身，不要任何解释或前缀。`;
      try {
        const res = await window.myIDE.llm.chat(cfg, [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: raw.slice(0, 1600) },
        ]);
        if (seq !== reqSeq || !pop.isConnected) return;
        if (res?.error || !res?.text) {
          bodyEl.textContent = '查询失败：' + (res?.error || '空响应');
          return;
        }
        lastResult = String(res.text).trim();
        bodyEl.textContent = lastResult;
        copyBtn.disabled = false;
        saveBtn.disabled = false;
      } catch (e) {
        if (seq === reqSeq && pop.isConnected) bodyEl.textContent = '查询失败：' + (e?.message || e);
      }
    };

    pop.querySelectorAll('[data-tr-mode]').forEach((b) => {
      b.onclick = () => { mode = b.dataset.trMode; void runQuery(); };
    });
    langSel.onchange = () => { targetLang = langSel.value; void runQuery(); };
    pop.querySelector('.rp-tr-close').onclick = () => closeInlineTranslate();
    copyBtn.onclick = async () => {
      if (!lastResult) return;
      await window.myIDE?.clip?.copy?.(lastResult);
      window.MI?.toast?.('已复制译文');
    };
    saveBtn.onclick = async () => {
      if (!lastResult || !onSaveNote) return;
      await onSaveNote(lastResult);
      closeInlineTranslate();
    };
    aiBtn.onclick = () => {
      closeInlineTranslate();
      if (onAskAi) onAskAi(raw, lastResult);
      else window.Reader?.askAiWithContext?.('translate', raw);
    };

    anchorEl.appendChild(pop);
    const bounds = anchorEl.getBoundingClientRect();
    const pw = pop.offsetWidth || 340;
    const ph = pop.offsetHeight || 200;
    const left = Math.max(10, Math.min(bounds.width - pw - 10, (clientX || bounds.left + bounds.width / 2) - bounds.left - pw / 2));
    const preferTop = (clientY || bounds.top + 120) - bounds.top + 14;
    const top = preferTop + ph > bounds.height - 10
      ? Math.max(10, (clientY || bounds.top + 120) - bounds.top - ph - 14)
      : Math.max(10, preferTop);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';

    const onOutside = (e) => { if (!pop.contains(e.target)) closeInlineTranslate(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeInlineTranslate(); } };
    setTimeout(() => {
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    activeTrPop = pop;
    activeTrCleanup = () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey, true);
    };
    void runQuery();
    return pop;
  }

  // ---------- 双书平行阅读控制器（支持 PDF + PDF / EPUB + PDF / EPUB + EPUB） ----------
  function mountParallelTextPane(stageEl, filePath, onProgress) {
    let disposed = false;
    let session = null;
    let chapters = [];
    let index = 0;
    let loading = false;

    const scroll = document.createElement('div');
    scroll.className = 'rp-parallel-text-scroll';
    const article = document.createElement('article');
    article.className = 'rp-parallel-text-article';
    article.textContent = '正在加载对照书籍…';
    scroll.appendChild(article);

    const foot = document.createElement('div');
    foot.className = 'rp-parallel-text-foot';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button'; prevBtn.className = 'rp-parallel-btn'; prevBtn.textContent = '上一章';
    const infoSpan = document.createElement('span');
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button'; nextBtn.className = 'rp-parallel-btn'; nextBtn.textContent = '下一章';
    foot.append(prevBtn, infoSpan, nextBtn);
    stageEl.replaceChildren(scroll, foot);

    const renderChapter = async (nextIdx, silent = false) => {
      if (disposed || !session || loading) return;
      const clamped = Math.max(0, Math.min(chapters.length - 1, nextIdx));
      loading = true;
      index = clamped;
      prevBtn.disabled = index <= 0;
      nextBtn.disabled = index >= chapters.length - 1;
      infoSpan.textContent = `${index + 1} / ${chapters.length} · ${chapters[index]?.title || ''}`;
      try {
        const pg = await window.myIDE.reader.page(session, index);
        if (disposed || !pg?.ok) return;
        article.replaceChildren();
        for (const blk of pg.blocks || []) {
          if (blk.type === 'text') {
            for (const line of String(blk.text || '').split(/\n+/)) {
              if (!line.trim()) continue;
              const p = document.createElement('p');
              p.textContent = line;
              article.appendChild(p);
            }
          }
        }
        scroll.scrollTop = 0;
        if (!silent) onProgress?.({ index, total: chapters.length, ratio: chapters.length > 1 ? index / (chapters.length - 1) : 0 });
      } finally {
        loading = false;
      }
    };

    prevBtn.onclick = () => void renderChapter(index - 1);
    nextBtn.onclick = () => void renderChapter(index + 1);

    (async () => {
      try {
        if (!window.myIDE?.reader?.open) throw Error('当前环境不支持打开该格式');
        const res = await window.myIDE.reader.open(filePath);
        if (disposed) { if (res?.session) window.myIDE.reader.close(res.session).catch(() => {}); return; }
        if (!res?.ok) throw Error(res?.error || '打开对照书籍失败');
        session = res.session;
        chapters = res.chapters || [];
        if (chapters.length) await renderChapter(0, true);
      } catch (e) {
        if (!disposed) article.textContent = '加载失败：' + (e?.message || e);
      }
    })();

    return {
      syncTo({ ratio, delta }) {
        if (disposed || !chapters.length) return;
        if (Number.isFinite(delta) && delta !== 0) {
          void renderChapter(index + delta, true);
        } else if (Number.isFinite(ratio)) {
          const target = Math.round(Math.max(0, Math.min(1, ratio)) * Math.max(0, chapters.length - 1));
          if (target !== index) void renderChapter(target, true);
        }
      },
      dispose() {
        disposed = true;
        if (session) { window.myIDE?.reader?.close?.(session).catch(() => {}); session = null; }
      },
    };
  }

  function createParallelController({ hostEl, primaryBodyEl, getPrimaryProgress, syncPrimary, onToggle }) {
    let open = false;
    let syncLocked = true;
    let swapped = false;
    let syncing = false;
    let wrap = null;
    let divider = null;
    let pane = null;
    let stage = null;
    let secondaryHandle = null;
    let secondaryPath = '';
    let lastPrimaryIndex = null;

    const disposeSecondary = () => {
      if (secondaryHandle) {
        try { secondaryHandle.dispose?.(); } catch {}
        secondaryHandle = null;
      }
      secondaryPath = '';
    };

    const loadSecondary = (filePath) => {
      disposeSecondary();
      if (!filePath || !stage) return;
      secondaryPath = filePath;
      if (/\.pdf$/i.test(filePath) && window.PdfReader?.mount) {
        const subShell = window.PdfReader.mount({ path: filePath, embedded: true });
        stage.replaceChildren(subShell);
        secondaryHandle = {
          syncTo({ ratio, delta }) {
            const api = subShell.__pdfApi;
            if (!api) return;
            const total = api.getTotalPages();
            if (!total) return;
            if (Number.isFinite(delta) && delta !== 0) {
              api.gotoPage(Math.max(0, Math.min(total - 1, api.getCurrentPage() + delta)));
            } else if (Number.isFinite(ratio)) {
              api.gotoPage(Math.round(Math.max(0, Math.min(1, ratio)) * Math.max(0, total - 1)));
            }
          },
          dispose() { try { subShell.previewDispose?.(); } catch {} },
        };
      } else {
        secondaryHandle = mountParallelTextPane(stage, filePath, (prog) => {
          if (!syncLocked || syncing) return;
          syncing = true;
          try { syncPrimary?.(prog); } finally { setTimeout(() => { syncing = false; }, 120); }
        });
      }
    };

    const openSplit = (initialPath = '') => {
      if (open) { if (initialPath) loadSecondary(initialPath); return; }
      open = true;
      wrap = document.createElement('div');
      wrap.className = 'rp-parallel-wrap';
      const primaryWrap = document.createElement('div');
      primaryWrap.className = 'rp-parallel-primary';
      primaryBodyEl.replaceWith(wrap);
      primaryWrap.appendChild(primaryBodyEl);

      divider = document.createElement('div');
      divider.className = 'rp-parallel-divider';
      divider.title = '拖动调整双书分屏比例';
      divider.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const onMove = (ev) => {
          const r = wrap.getBoundingClientRect();
          if (!r.width) return;
          const pct = swapped
            ? Math.max(25, Math.min(75, ((r.right - ev.clientX) / r.width) * 100))
            : Math.max(25, Math.min(75, ((ev.clientX - r.left) / r.width) * 100));
          primaryWrap.style.flex = `0 0 ${pct.toFixed(1)}%`;
          pane.style.flex = `1 1 ${(100 - pct).toFixed(1)}%`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      pane = document.createElement('section');
      pane.className = 'rp-parallel-pane';
      pane.setAttribute('aria-label', '平行对照阅读');

      const bar = document.createElement('div');
      bar.className = 'rp-parallel-bar';
      const select = document.createElement('select');
      select.className = 'rp-parallel-select';
      select.setAttribute('aria-label', '选择对照书籍');
      const populateBooks = () => {
        const cur = select.value;
        select.replaceChildren();
        const opt0 = document.createElement('option');
        opt0.value = ''; opt0.textContent = '选择书架中的对照书籍…';
        select.appendChild(opt0);
        const books = window.Reader?.library?.() || [];
        for (const b of books) {
          const o = document.createElement('option');
          o.value = b.path;
          o.textContent = `[${b.format || 'BOOK'}] ${b.title}`;
          select.appendChild(o);
        }
        if (cur) select.value = cur;
      };
      populateBooks();
      select.onchange = () => { if (select.value) loadSecondary(select.value); };

      const pickBtn = document.createElement('button');
      pickBtn.type = 'button'; pickBtn.className = 'rp-parallel-btn'; pickBtn.textContent = '打开文件';
      pickBtn.onclick = async () => {
        const picked = await window.myIDE?.fs?.pickFile?.('选择对照阅读的书籍或 PDF', [
          { name: '书籍与文档', extensions: ['pdf', 'epub', 'txt', 'md', 'markdown'] },
        ]);
        if (picked) loadSecondary(picked);
      };

      const syncBtn = document.createElement('button');
      syncBtn.type = 'button'; syncBtn.className = 'rp-parallel-btn'; syncBtn.textContent = '联动翻页';
      syncBtn.setAttribute('aria-pressed', String(syncLocked));
      syncBtn.onclick = () => {
        syncLocked = !syncLocked;
        syncBtn.setAttribute('aria-pressed', String(syncLocked));
      };

      const swapBtn = document.createElement('button');
      swapBtn.type = 'button'; swapBtn.className = 'rp-parallel-btn'; swapBtn.textContent = '交换左右';
      swapBtn.onclick = () => {
        swapped = !swapped;
        wrap.classList.toggle('is-swapped', swapped);
      };

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button'; closeBtn.className = 'rp-parallel-btn'; closeBtn.textContent = '关闭';
      closeBtn.onclick = () => closeSplit();

      bar.append(select, pickBtn, syncBtn, swapBtn, closeBtn);
      stage = document.createElement('div');
      stage.className = 'rp-parallel-stage';
      const empty = document.createElement('div');
      empty.className = 'rp-parallel-empty';
      empty.innerHTML = '<div><strong>双书平行对照阅读</strong></div><div>从上方下拉框选择书架中的另一本书，或点「打开文件」载入译本 / 辞典 / PDF 论文对照。</div>';
      stage.appendChild(empty);
      pane.append(bar, stage);

      wrap.append(primaryWrap, divider, pane);
      lastPrimaryIndex = getPrimaryProgress?.()?.index ?? null;
      if (initialPath) {
        if ([...select.options].some((o) => o.value === initialPath)) select.value = initialPath;
        loadSecondary(initialPath);
      }
      onToggle?.(true);
    };

    const closeSplit = () => {
      if (!open) return;
      open = false;
      disposeSecondary();
      if (wrap?.isConnected) wrap.replaceWith(primaryBodyEl);
      wrap = null; divider = null; pane = null; stage = null;
      onToggle?.(false);
    };

    return {
      isOpen: () => open,
      toggle: (initialPath) => (open ? closeSplit() : openSplit(initialPath)),
      open: openSplit,
      close: closeSplit,
      notifyPrimaryProgress({ index, total }) {
        if (!open || !syncLocked || syncing || !secondaryHandle) return;
        const delta = lastPrimaryIndex != null && Number.isFinite(index) ? index - lastPrimaryIndex : 0;
        lastPrimaryIndex = index;
        const ratio = total > 1 ? index / (total - 1) : 0;
        syncing = true;
        try {
          secondaryHandle.syncTo(Math.abs(delta) <= 2 && delta !== 0 ? { delta, ratio } : { ratio });
        } finally {
          setTimeout(() => { syncing = false; }, 120);
        }
      },
      dispose: closeSplit,
    };
  }

  return {
    convertScript,
    applyArticleTransforms,
    getPdfCoverThumb,
    getCachedPdfCover,
    recordReadingTick,
    estimateRemainingText,
    buildObsidianMarkdown,
    exportNotesMarkdown,
    showInlineTranslate,
    closeInlineTranslate,
    createParallelController,
    HIGHLIGHT_STYLES: ['highlight', 'underline', 'squiggly'],
    HIGHLIGHT_COLORS: ['yellow', 'green', 'blue', 'pink'],
  };
})();
