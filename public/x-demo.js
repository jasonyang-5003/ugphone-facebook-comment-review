export const xDemoPostId = '1900000000000000000';

export const xDemoRows = [
  {
    id: xDemoPostId,
    text: 'Synthetic UgPhone campaign post',
    conversationId: xDemoPostId,
    author: { id: 'page' },
  },
  {
    id: '1900000000000000001',
    text: 'Joined the event with 00846129',
    conversationId: xDemoPostId,
    inReplyToId: xDemoPostId,
    author: { id: 'participant-one', userName: 'sample_user' },
  },
  {
    id: '1900000000000000002',
    text: 'Here is the screenshot! Server: Hong Kong',
    conversationId: xDemoPostId,
    inReplyToId: '1900000000000000001',
    author: { id: 'participant-one', userName: 'sample_user' },
    media: [{ type: 'photo', mediaUrlHttps: 'https://pbs.twimg.com/media/ugphone-demo-proof.jpg' }],
  },
  {
    id: '1900000000000000003',
    text: 'Ready to participate, UID 00734920. Server: Singapore',
    conversationId: xDemoPostId,
    inReplyToId: xDemoPostId,
    author: { id: 'participant-two', userName: 'sample_two' },
    media: [{ type: 'photo', mediaUrlHttps: 'https://pbs.twimg.com/media/ugphone-demo-proof.jpg' }],
  },
  {
    id: '1900000000000000004',
    text: 'Thanks for hosting this event',
    conversationId: xDemoPostId,
    inReplyToId: xDemoPostId,
    author: { id: 'participant-three', userName: 'sample_three' },
  },
  {
    id: '1900000000000000005',
    text: 'UID 88990011',
    conversationId: '1800000000000000000',
    inReplyToId: '1800000000000000000',
    author: { id: 'outside-conversation' },
  },
];
