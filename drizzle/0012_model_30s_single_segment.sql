UPDATE company SET sop = sop || char(10) || '模型口径（2026-12-17新模型）：视频一次可生成30秒，≤30秒一段直出、不拆段不拼接，阿编按30秒叙事弧写节拍、镜子只出1条带时间轴的提示词、严严查段内连贯与一致性；>30秒才按每段≤30秒分段（60秒=2段、90秒=3段），段间真实末帧接力后合成，严严另查接缝。成本按生成单元估算（视频单元=ceil(总时长/30)），30秒片按1个视频单元报价，不按旧10秒分段虚报。图片新模型提示词一次写清主体/构图/光线/风格/参考图分工，少堆关键词与负面词串。' WHERE sop NOT LIKE '%模型口径（2026-12-17新模型）%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；新模型口径：视频30秒一段直出，按30秒叙事弧写节拍，>30秒才分章' WHERE title = '编剧' AND duties NOT LIKE '%30秒一段%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；新模型口径：≤30秒只出1条带时间轴的提示词，>30秒才分段标接点；图片提示词按新图片模型写清主体/构图/光线/风格/参考图分工' WHERE title = '分镜导演' AND duties NOT LIKE '%30秒%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；新模型口径：≤30秒一段直出不拼接，>30秒逐段末帧接力后合成；报价按生成单元（视频单元=ceil(时长/30)）' WHERE role_key = 'canvas_admin' AND duties NOT LIKE '%30秒一段%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；新模型口径：≤30秒查段内连贯与一致性，>30秒才另查段间接缝' WHERE title = '一致性质检' AND duties NOT LIKE '%段内连贯%';
--> statement-breakpoint
UPDATE employees SET duties = duties || '；新模型口径：选题与附件分析按30秒单段节拍评估，封面图提示词按新图片模型写' WHERE title = '选题运营' AND duties NOT LIKE '%30秒单段%';
