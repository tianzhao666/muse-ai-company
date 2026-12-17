UPDATE employees SET channel = 'muse' WHERE channel = 'api' AND api_config_id IS NULL;
--> statement-breakpoint
UPDATE company SET sop = REPLACE(sop, '4. API 员工失败就停住报错，绝不悄悄改走 Muse 额度；网页平台员工的回复原文呈现，不改写不冒充。', '4. 所有员工默认使用 Muse 原生模型；主人接入 API 后可把某名员工或某个类别切换为 API 模型，切换后优先 API、失败停住报错，绝不悄悄改走 Muse 额度，也可随时切回 Muse。网页平台员工的回复原文呈现，不改写不冒充。');
