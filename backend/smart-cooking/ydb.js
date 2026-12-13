'use strict';
// YDB Document API is DynamoDB-compatible; conditional PutItem is atomic.
function createYdbRepository({client,table,GetItemCommand,PutItemCommand}) {
  if(!client||!table)throw Error('YDB configuration missing');
  return {
    async get(user) {
      const r=await client.send(new GetItemCommand({TableName:table,Key:{user_id:{S:user}},ConsistentRead:true}));
      if(!r.Item)return null;
      return {revision:Number(r.Item.revision.N),state:JSON.parse(r.Item.state.S)};
    },
    async compareAndSet(user,expected,next) {
      const input={TableName:table,Item:{user_id:{S:user},revision:{N:String(next.revision)},state:{S:JSON.stringify(next.state)}},ConditionExpression:expected===0?'attribute_not_exists(user_id)':'#r = :expected'};
      if(expected!==0){input.ExpressionAttributeNames={'#r':'revision'};input.ExpressionAttributeValues={':expected':{N:String(expected)}}}
      try {await client.send(new PutItemCommand(input));return true;}catch(e){if(e.name==='ConditionalCheckFailedException')return false;throw e;}
    }
  };
}
module.exports={createYdbRepository};
