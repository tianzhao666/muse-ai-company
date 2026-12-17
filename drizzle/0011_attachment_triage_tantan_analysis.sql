UPDATE company SET sop = sop || char(10) || '附件分工：秘书桃第一棒接收指令与附件并分诊（只做要不要分析的初步判断，不下深度分析结论）；需要分析的叫探探做附件分析（看图/视频抽帧/文档提炼/音频转写/链接核查），探探以本人身份汇报分析简报+后续分工建议；简报出来后秘书再根据简报安排阿编/镜子/布布/严严等后续任务并汇总。不需要分析的简单附件/指令秘书可直接安排。秘书不冒充探探发言，下游不绕过探探简报开工。' WHERE sop NOT LIKE '%附件分工：秘书桃第一棒%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；统一承接会议室附件分析（秘书分诊后叫探探，产出分析简报+分工建议）' WHERE name = '探探' AND title = '选题运营' AND duties NOT LIKE '%附件分析%';
--> statement-breakpoint
UPDATE employees SET skills = skills || '、附件分析简报' WHERE name = '探探' AND title = '选题运营' AND skills NOT LIKE '%附件分析%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；附件先分诊，需要分析叫探探，简报后排活' WHERE fixed = 2 AND duties NOT LIKE '%分诊%';
--> statement-breakpoint
UPDATE employees SET skills = skills || '、附件分诊' WHERE fixed = 2 AND skills NOT LIKE '%分诊%';
