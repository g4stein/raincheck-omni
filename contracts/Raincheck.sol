// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "@reactive/src/base/AbstractReactive.sol";
import {AbstractCallback} from "@reactive/src/base/AbstractCallback.sol";
import {IPayable} from "@reactive/src/interfaces/IPayable.sol";
import {ISystemContract} from "@reactive/src/interfaces/ISystemContract.sol";

/// One deployment represents one access point and its two enrolled probe wallets.
/// Each signed Ethereum transaction commits to the corresponding offline evidence.
contract OutageInbox {
    address public immutable first;
    address public immutable second;
    mapping(address => mapping(bytes32 => bool)) public submitted;
    event Downtime(uint8 indexed witness, uint64 start, uint64 end, bytes32 evidence);

    constructor(address a, address b) {
        require(a != address(0) && b != address(0) && a != b, "distinct probes required");
        first = a;
        second = b;
    }

    function report(uint64 start, uint64 end, bytes32 evidence) external {
        require(msg.sender == first || msg.sender == second, "unknown probe");
        require(start < end && end <= block.timestamp && evidence != bytes32(0), "invalid observation");
        if (submitted[msg.sender][evidence]) return;
        submitted[msg.sender][evidence] = true;
        emit Downtime(msg.sender == first ? 0 : 1, start, end, evidence);
    }
}

/// A short demonstration plan tracks each purchased second in a bitmap.
/// Absolute cumulative credits tolerate duplicate and out-of-order callbacks.
contract RaincheckPolicy is AbstractReactive {
    address public immutable owner;
    address public immutable inbox;
    uint256 public immutable originChain;
    uint64 public immutable start;
    uint64 public immutable paidThrough;
    uint256 public constant TOPIC = uint256(keccak256("Downtime(uint8,uint64,uint64,bytes32)"));
    address public registry;
    uint256[2] public observed;
    uint16 public credit;

    constructor(uint256 chain, address source, uint64 from, uint64 until) payable {
        require(chain != 0 && source != address(0), "invalid source");
        require(until > from && until - from <= 256, "demo plan is 1-256 seconds");
        owner = msg.sender;
        originChain = chain;
        inbox = source;
        start = from;
        paidThrough = until;
        SYSTEM.subscribe(chain, source, TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function bindRegistry(address destination) external {
        require(msg.sender == owner && registry == address(0) && destination != address(0), "invalid binding");
        registry = destination;
        if (credit > 0) _publish();
    }

    function retry() external {
        require(msg.sender == owner && registry != address(0) && credit > 0, "nothing to retry");
        _publish();
    }

    function react(LogRecord calldata log) external override onlySystem {
        if (log.chainId != originChain || log.contractAddress != inbox || log.topic0 != TOPIC || log.topic1 > 1) return;
        (uint64 from, uint64 until,) = abi.decode(log.data, (uint64, uint64, bytes32));
        if (from < start) from = start;
        if (until > paidThrough) until = paidThrough;
        if (from >= until) return;
        uint256 mask = (type(uint256).max >> (256 - uint256(until - from))) << (from - start);
        uint256 added = mask & ~observed[log.topic1] & observed[1 - log.topic1];
        observed[log.topic1] |= mask;
        if (added == 0) return;
        while (added != 0) {
            added &= added - 1;
            ++credit;
        }
        if (registry != address(0)) _publish();
    }

    function _publish() internal {
        SYSTEM.requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0({
            chainId: originChain, recipient: registry, gasLimit: 400000,
            payload: abi.encodeCall(AccessRegistry.extend, (address(0), credit))
        }));
    }
}

contract AccessRegistry is AbstractCallback {
    uint64 public immutable start;
    uint64 public immutable paidThrough;
    uint16 public credit;
    event Extended(uint16 creditedSeconds, uint256 expiry);

    constructor(IPayable proxy, address policy, uint64 from, uint64 until) payable AbstractCallback(proxy, policy) {
        require(address(proxy) != address(0) && policy != address(0), "invalid callback configuration");
        require(until > from && until - from <= 256, "invalid demo period");
        start = from;
        paidThrough = until;
    }

    function expiry() public view returns (uint256) { return uint256(paidThrough) + credit; }

    function extend(address sender, uint16 total) external onlyServiceProvider onlyCallbackSender(sender) {
        require(total <= paidThrough - start, "credit exceeds purchased time");
        if (total <= credit) return;
        credit = total;
        emit Extended(total, expiry());
    }
}
