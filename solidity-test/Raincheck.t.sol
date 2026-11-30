// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;
import "../contracts/Raincheck.sol";
import {IReactive} from "@reactive/src/interfaces/IReactive.sol";

interface Vm {
    function etch(address target, bytes calldata code) external;
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
}

contract SystemStub {
    bytes public payload;
    address public recipient;
    function subscribe(uint256,address,uint256,uint256,uint256,uint256) external {}
    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        payload = c.payload;
        recipient = c.recipient;
    }
}

contract RaincheckTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant system = 0x8888888888888888888888888888888888888888;
    address constant a = address(0x11);
    address constant b = address(0x22);
    OutageInbox inbox;
    RaincheckPolicy policy;
    AccessRegistry registry;

    function setUp() public {
        vm.etch(system, address(new SystemStub()).code);
        inbox = new OutageInbox(a,b);
        policy = new RaincheckPolicy(84532,address(inbox),100,200);
        registry = new AccessRegistry(IPayable(payable(system)),address(policy),100,200);
        policy.bindRegistry(address(registry));
    }
    function deliver(uint256 witness,uint64 from,uint64 until) internal {
        IReactive.LogRecord memory r;
        r.chainId = 84532;
        r.contractAddress = address(inbox);
        r.topic0 = policy.TOPIC();
        r.topic1 = witness;
        r.data = abi.encode(from,until,bytes32(uint256(1)));
        vm.prank(system);
        policy.react(r);
    }
    function testOverlapAndRedelivery() public {
        deliver(1,125,175);
        deliver(0,110,170);
        deliver(0,110,170);
        require(policy.credit() == 45);
        require(SystemStub(system).recipient() == address(registry));
        require(keccak256(SystemStub(system).payload()) ==
            keccak256(abi.encodeCall(AccessRegistry.extend,(address(0),uint16(45)))));
        vm.prank(system);
        registry.extend(address(policy),45);
        vm.prank(system);
        registry.extend(address(policy),30);
        require(registry.expiry() == 245);
    }
    function testClipsOutsidePlan() public {
        deliver(0,50,250);
        deliver(1,75,225);
        require(policy.credit() == 100);
    }
    function testOnlyAuthorizedReportersAndCallback() public {
        vm.warp(500);
        (bool ok,) = address(inbox).call(abi.encodeCall(OutageInbox.report,(100,120,bytes32(uint256(1)))));
        require(!ok);
        vm.prank(a);
        inbox.report(100,120,bytes32(uint256(1)));
        (ok,) = address(registry).call(abi.encodeCall(AccessRegistry.extend,(address(policy),uint16(1))));
        require(!ok);
        vm.prank(system);
        (ok,) = address(registry).call(abi.encodeCall(AccessRegistry.extend,(address(1),uint16(1))));
        require(!ok);
    }
}
