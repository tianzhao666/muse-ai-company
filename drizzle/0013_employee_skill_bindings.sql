CREATE TABLE employee_skills (
  id integer PRIMARY KEY AUTOINCREMENT,
  employee_id integer NOT NULL,
  skill_key text NOT NULL,
  name text NOT NULL DEFAULT '',
  core_rules text NOT NULL DEFAULT '',
  enabled integer NOT NULL DEFAULT 1,
  is_custom integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0,
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX employee_skills_emp_key ON employee_skills (employee_id, skill_key);
--> statement-breakpoint
UPDATE company SET sop = sop || char(10) || '13. 共享技能库（与 Muse画布同一套核心规则）：阿编绑30秒叙事节拍+六段式骨架，镜子绑镜头配方卡+电影术语+图片写法，布布绑生成执行顺序门+六段式落地，严严绑质检清单，探探绑封面选题+图片写法；主人可在员工详情里勾选启用/停用、更换绑定、添加自定义技能。派活注入只带该员工已启用技能的精简核心规则，停用的不注入。与已有技能卡或30秒口径冲突时以已有技能卡与30秒口径为准，别家模型（Seedance/可灵/Veo等）专属语法不注入。技能来源：video-shotcraft（Apache-2.0）、muse-video-prompt-skill（MIT）、smixs/visual-skills（CC BY 4.0，Serge Shima — github.com/smixs/visual-skills）、cinematic-video-prompt-skill（MIT）、universal-video-skills（MIT），均自写改写适配 Muse 自家模型。' WHERE sop NOT LIKE '%共享技能库（与 Muse画布同一套核心规则）%';
