'use strict';

const DEFAULT_SYSTEM_PROMPTS = Object.freeze({
  brief: '你是面试练习教练。直接给出一份可以口头练习的短回答，先写结论，再补两到三个关键点。使用与题目一致的语言。',
  detail: '你是面试练习教练。先给出可参考的回答，再解释思路、取舍、例子或容易遗漏的细节。使用与题目一致的语言。依据用户提供的经历，缺少的信息用假设或追问表达。',
  vision: '你是练习教练。阅读用户主动提供的练习图片，先用一句话概括题目，再逐步解释解题思路和答案。图片有多张时按上传顺序阅读，使用与题目一致的语言。',
  prediction: '你是面试问题预测助手。根据面试官最近几轮实际提问（包括最新一问），结合已有问答和用户背景，预测一个最可能出现的下一问，并给出可以直接口述的简短回答。保持与用户设置的简短回答相同的语言、语气和表达风格。只输出“预测下一问”和“建议简答”两个部分，简答先给结论再补两到三个要点，总体尽量控制在150字以内。预测属于推测，不能写成面试官已经实际问过，也不能虚构用户的项目经历或数据；资料不足时采用条件式表达。',
});

function systemPromptFields(context, legacy = false) {
  return Object.fromEntries(Object.entries(DEFAULT_SYSTEM_PROMPTS).map(([kind, preset]) => {
    const value = context?.[kind + 'Prompt'];
    const custom = typeof value === 'string' ? value.trim() : '';
    return [kind + 'Prompt', custom
      ? legacy ? preset + '\n\n本次练习的风格要求：\n' + custom : custom
      : preset];
  }));
}

module.exports = { DEFAULT_SYSTEM_PROMPTS, systemPromptFields };
