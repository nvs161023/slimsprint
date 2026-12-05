'use strict';
// All conditional operations are atomic within a Document API row.
function createRepository({client,table,GetItemCommand,PutItemCommand}){
 if(!table||!client)throw Error('Missing storage configuration');
 return {
  async get(pk){const response=await client.send(new GetItemCommand({TableName:table,Key:{pk:{S:pk}},ConsistentRead:true}));const item=response.Item;if(!item)return null;return {version:Number(item.revision.N),value:JSON.parse(item.payload.S)};},
  async cas(pk,version,value,expiresAt){const Item={pk:{S:pk},revision:{N:String(version+1)},payload:{S:JSON.stringify(value)}};if(Number.isFinite(expiresAt))Item.expires_at={N:String(Math.floor(expiresAt/1000))};const input={TableName:table,Item,ConditionExpression:version===0?'attribute_not_exists(pk)':'#v = :expected'};if(version!==0){input.ExpressionAttributeNames={'#v':'revision'};input.ExpressionAttributeValues={':expected':{N:String(version)}};}try{await client.send(new PutItemCommand(input));return true;}catch(error){if(error.name==='ConditionalCheckFailedException')return false;throw error;}}
 };
}
module.exports={createRepository};
